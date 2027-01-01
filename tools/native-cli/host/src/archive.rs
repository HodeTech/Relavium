//! The archive digest is checked by the delivery layer before decoding. Only
//! ordinary files in the signed manifest may enter a private staging directory.
//! The caller discards it on any error and owns the durability barrier.
use crate::{ENTRY, valid_hash};
use flate2::bufread::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, Metadata};
use std::io::{self, BufReader, Error, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::Path;

const MIB: u64 = 1024 * 1024;
const MAX_FILES: usize = 25_000;
const MAX_TOTAL: u64 = 512 * MIB;
const MAX_FILE: u64 = 192 * MIB;
const MAX_MANIFEST: u64 = 8 * MIB;
const INDEX: &str = "files.json";

fn invalid() -> Error {
    Error::new(ErrorKind::InvalidData, "invalid native package")
}

fn require(condition: bool) -> io::Result<()> {
    if condition { Ok(()) } else { Err(invalid()) }
}

fn valid_path(name: &str) -> bool {
    name.len() <= 768
        && name.is_ascii()
        && name.split('/').all(|part| {
            let base = part
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end()
                .to_ascii_lowercase();
            !part.is_empty()
                && part.len() <= 240
                && !part.ends_with(['.', ' '])
                && !matches!(
                    base.as_str(),
                    "aux" | "nul" | "prn" | "con" | "conin$" | "conout$"
                )
                && !matches!(
                    base.as_bytes(),
                    [b'c', b'o', b'm', b'0'..=b'9'] | [b'l', b'p', b't', b'0'..=b'9']
                )
                && !part
                    .bytes()
                    .any(|b| b.is_ascii_control() || br#"\:*?"<>|"#.contains(&b))
        })
}

fn mode(name: &str) -> u32 {
    match name {
        ENTRY | "runtime/Relavium" | "maintain" | "launcher" => 0o755,
        _ => 0o644,
    }
}

fn inspect(path: &Path) -> io::Result<Metadata> {
    let meta = path.symlink_metadata()?;
    require(meta.is_dir() || meta.is_file())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x400;
        require(meta.file_attributes() & REPARSE_POINT == 0)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        require(meta.is_dir() || meta.nlink() == 1)?;
    }
    Ok(meta)
}

fn installed(path: &Path) -> io::Result<Metadata> {
    let meta = inspect(path)?;
    crate::regular(&meta)?;
    #[cfg(windows)]
    crate::windows::validate(path)?;
    Ok(meta)
}

// Canonical key order is shared with bundle.py. Re-encoding also catches duplicate keys.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    files: BTreeMap<String, String>,
    protocol: u8,
    target: String,
    version: String,
}

struct Inventory<'a> {
    target: &'a str,
    version: &'a str,
    manifest_hash: &'a str,
    files: BTreeMap<String, String>,
    dirs: BTreeSet<String>,
    remaining: u64,
}

impl<'a> Inventory<'a> {
    fn new(target: &'a str, version: &'a str, manifest_hash: &'a str) -> Self {
        Self {
            target,
            version,
            manifest_hash,
            files: BTreeMap::new(),
            dirs: BTreeSet::new(),
            remaining: MAX_TOTAL,
        }
    }

    fn accept_manifest(&mut self, bytes: &[u8]) -> io::Result<()> {
        require(hex::encode(Sha256::digest(bytes)) == self.manifest_hash)?;
        let doc: Manifest = serde_json::from_slice(bytes).map_err(|_| invalid())?;
        require(
            doc.protocol == 1
                && doc.version == self.version
                && doc.target == self.target
                && doc.files.len() < MAX_FILES,
        )?;
        let mut canonical = serde_json::to_vec(&doc)?;
        canonical.push(b'\n');
        require(canonical == bytes)?;
        let suffix = if self.target.ends_with("-windows-msvc") {
            ".exe"
        } else {
            ""
        };
        for key in [
            ENTRY,
            "sbom.json",
            "rust-sbom.json",
            "rust-notices.txt",
            "node_modules/relavium/LICENSE",
            "runtime/LICENSE",
            "build.json",
            "node_modules/relavium/package.json",
        ] {
            require(doc.files.contains_key(key))?;
        }
        for key in ["runtime/Relavium", "launcher", "maintain"] {
            require(doc.files.contains_key(&format!("{key}{suffix}")))?;
        }
        let mut folded = BTreeSet::from([INDEX.to_string()]);
        for (name, hash) in &doc.files {
            require(valid_path(name) && folded.insert(name.to_ascii_lowercase()))?;
            require(valid_hash(hash))?;
            for (end, _) in name.match_indices('/') {
                let dir = &name[..end];
                if self.dirs.insert(dir.to_string()) {
                    require(
                        self.dirs.len() <= MAX_FILES && folded.insert(dir.to_ascii_lowercase()),
                    )?;
                }
            }
        }
        self.files = doc.files;
        Ok(())
    }

    // Both extraction and re-verification consume the exact set, once.
    fn consume(
        &mut self,
        name: &str,
        size: u64,
        input: impl Read,
        mut output: impl Write,
    ) -> io::Result<()> {
        require(size <= MAX_FILE && size <= self.remaining)?;
        if self.remaining == MAX_TOTAL {
            require(name == INDEX && size <= MAX_MANIFEST)?;
            let mut bytes = Vec::new();
            input.take(size + 1).read_to_end(&mut bytes)?;
            require(bytes.len() as u64 == size)?;
            self.accept_manifest(&bytes)?;
            output.write_all(&bytes)?;
        } else {
            let expected = self.files.remove(name).ok_or_else(invalid)?;
            let mut hash = Sha256::new();
            let mut limited = input.take(size + 1);
            let mut seen = 0;
            let mut buf = [0; 64 * 1024];
            loop {
                let count = limited.read(&mut buf)?;
                if count == 0 {
                    break;
                }
                seen += count as u64;
                require(seen <= size)?;
                hash.update(&buf[..count]);
                output.write_all(&buf[..count])?;
            }
            require(seen == size && hex::encode(hash.finalize()) == expected)?;
        }
        self.remaining -= size;
        Ok(())
    }

    fn write(
        &mut self,
        root: &Path,
        entry: &[u8],
        size: u64,
        permissions: u32,
        data: impl Read,
    ) -> io::Result<()> {
        let name = std::str::from_utf8(entry.strip_prefix(b"relavium/").ok_or_else(invalid)?)
            .map_err(|_| invalid())?;
        let admitted = if self.remaining == MAX_TOTAL {
            name == INDEX
        } else {
            self.files.contains_key(name)
        };
        require(admitted && permissions == mode(name))?;
        let path = root.join(name);
        let mut file = File::create_new(path)?;
        self.consume(name, size, data, &mut file)?;
        if name == INDEX {
            // Create parents in sorted order, once. A filesystem alias (e.g.
            // a short Windows directory name) must fail instead of merging.
            let builder = fs::DirBuilder::new();
            #[cfg(unix)]
            let mut builder = builder;
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                // Package file modes are portable. Extraction directories belong
                // to this installation's owner, even with a permissive umask.
                builder.mode(0o700);
            }
            for directory in &self.dirs {
                builder.create(root.join(directory))?;
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(permissions))?;
        }
        Ok(())
    }

    fn complete(&self) -> io::Result<()> {
        require(self.remaining < MAX_TOTAL && self.files.is_empty())
    }
}

pub fn verify(dest: &Path, target: &str, version: &str, manifest_hash: &str) -> io::Result<()> {
    require(installed(dest)?.is_dir())?;
    let mut inventory = Inventory::new(target, version, manifest_hash);
    let index = dest.join(INDEX);
    let meta = installed(&index)?;
    require(meta.is_file())?;
    inventory.consume(INDEX, meta.len(), File::open(index)?, io::sink())?;
    let mut pending = vec![dest.to_path_buf()];
    while let Some(directory) = pending.pop() {
        crate::progress::checkpoint()?;
        for entry in fs::read_dir(directory)? {
            let path = entry?.path();
            let name = path
                .strip_prefix(dest)
                .map_err(|_| invalid())?
                .to_str()
                .ok_or_else(invalid)?
                .replace(std::path::MAIN_SEPARATOR, "/");
            let meta = installed(&path)?;
            if meta.is_dir() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    require(meta.permissions().mode() & 0o777 == 0o700)?;
                }
                require(inventory.dirs.remove(&name))?;
                pending.push(path);
            } else {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    require(meta.permissions().mode() & 0o7777 == mode(&name))?;
                }
                if name != INDEX {
                    inventory.consume(&name, meta.len(), File::open(path)?, io::sink())?;
                }
            }
        }
    }
    require(inventory.dirs.is_empty())?;
    inventory.complete()
}

pub fn extract(
    archive: &Path,
    dest: &Path,
    target: &str,
    version: &str,
    manifest_hash: &str,
) -> io::Result<()> {
    require(inspect(dest)?.is_dir() && fs::read_dir(dest)?.next().is_none())?;
    let info = inspect(archive)?;
    require(info.is_file() && info.len() <= 128 * MIB)?;
    let mut inventory = Inventory::new(target, version, manifest_hash);
    let file = BufReader::new(File::open(archive)?);
    if target.ends_with("-windows-msvc") {
        unzip(file, dest, &mut inventory)?;
    } else {
        untar(file, dest, &mut inventory)?;
    }
    inventory.complete()
}

// Read raw headers so a PAX extension cannot request an unbounded allocation.
// Python emits just one path record for names longer than 100 bytes.
fn untar(input: BufReader<File>, dest: &Path, inventory: &mut Inventory<'_>) -> io::Result<()> {
    let mut archive = tar::Archive::new(GzDecoder::new(input));
    let mut next_path: Option<Vec<u8>> = None;
    for item in archive.entries()?.raw(true) {
        crate::progress::checkpoint()?;
        let mut file = item?;
        let header = file.header();
        let size = file.size();
        if header.entry_type().is_pax_local_extensions() {
            require(next_path.is_none() && size <= 1024)?;
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)?;
            require(
                bytes.len() as u64 == size
                    && bytes.last() == Some(&b'\n')
                    && bytes.iter().filter(|&&b| b == b'\n').count() == 1,
            )?;
            let path = tar::PaxExtensions::new(&bytes)
                .next()
                .ok_or_else(invalid)??;
            require(path.key_bytes() == b"path" && path.value_bytes().len() > 100)?;
            next_path = Some(path.value_bytes().to_vec());
        } else {
            require(header.entry_type().is_file() && header.link_name_bytes().is_none())?;
            let name = header.path_bytes();
            let entry = match next_path.take() {
                Some(full) => {
                    require(name == &full[..100])?;
                    full
                }
                None => name.into_owned(),
            };
            inventory.write(dest, &entry, size, header.mode()?, file)?;
        }
    }
    // tar stops after one end block. Require the second one, reject hidden
    // entries, and read through the gzip checksum without accepting a second stream.
    let mut decoder = archive.into_inner();
    let mut tail = Vec::new();
    decoder.by_ref().take(10241).read_to_end(&mut tail)?;
    require(
        next_path.is_none()
            && (512..=10240).contains(&tail.len())
            && tail.len().is_multiple_of(512)
            && tail.iter().all(|&b| b == 0),
    )?;
    require(decoder.into_inner().read(&mut [0])? == 0)
}

fn unzip(mut input: BufReader<File>, dest: &Path, inventory: &mut Inventory<'_>) -> io::Result<()> {
    // The writer emits a small, single-disk ZIP with no comments, extras or
    // descriptors. ZipArchive indexes by name, so also check the raw count.
    let end = input.seek(SeekFrom::End(-22))?;
    let mut footer = [0; 22];
    input.read_exact(&mut footer)?;
    let count = u16::from_le_bytes([footer[10], footer[11]]) as usize;
    require(
        footer[..8] == *b"PK\x05\x06\0\0\0\0"
            && footer[8..10] == footer[10..12]
            && count <= MAX_FILES
            && footer[20..] == [0, 0],
    )?;
    let mut zip = zip::ZipArchive::new(&mut input)?;
    require(zip.len() == count && zip.offset() == 0)?;
    let start = zip.central_directory_start();
    let mut position = start;
    let mut entries = Vec::with_capacity(count);
    for index in 0..count {
        crate::progress::checkpoint()?;
        let item = zip.by_index_raw(index)?;
        let permissions = item.unix_mode().ok_or_else(invalid)?;
        require(
            item.central_header_start() == position
                && item.is_file()
                && permissions & 0o170000 == 0o100000
                && item.compression() == zip::CompressionMethod::Deflated
                && item.compressed_size() <= 128 * MIB
                && item.name_raw().len() <= 780,
        )?;
        let name = item.name_raw().to_vec();
        position += 46 + name.len() as u64;
        entries.push((
            name,
            item.header_start(),
            item.compressed_size(),
            item.size(),
            item.crc32(),
            permissions & 0o7777,
        ));
    }
    require(position == end)?;
    drop(zip);
    // Independently check each local header against its central record. This
    // also rejects overlapping offsets and unindexed local entries.
    input.rewind()?;
    for (name, offset, compressed, size, crc, permissions) in entries {
        crate::progress::checkpoint()?;
        require(input.stream_position()? == offset)?;
        let item = zip::read::read_zipfile_from_stream(&mut input)?.ok_or_else(invalid)?;
        require(
            item.name_raw() == name
                && item.size() == size
                && item.compressed_size() == compressed
                && item.crc32() == crc
                && item.compression() == zip::CompressionMethod::Deflated
                && item.extra_data().is_none_or(|data| data.is_empty()),
        )?;
        inventory.write(dest, &name, size, permissions, item)?;
    }
    require(input.stream_position()? == start)
}

/// Read only the authenticated file list. Full verification is still required
/// before activation. Never use a file supplied by the working directory.
fn index(layout: &crate::Layout, v: &crate::Version) -> io::Result<Manifest> {
    let path = v.dir(layout)?.join(INDEX);
    crate::ordinary(&path, MAX_MANIFEST)?;
    let bytes = fs::read(path)?;
    crate::require(hex::encode(Sha256::digest(&bytes)) == v.manifest)?;
    let doc: Manifest = serde_json::from_slice(&bytes)?;
    crate::require(doc.protocol == 1 && doc.target == crate::TARGET && doc.version == v.version)?;
    Ok(doc)
}

pub fn member(layout: &crate::Layout, v: &crate::Version, key: &str) -> io::Result<String> {
    let doc = index(layout, v)?;
    doc.files
        .get(key)
        .filter(|h| valid_hash(h))
        .cloned()
        .ok_or_else(invalid)
}

/// An unchanged, signed migration set is necessary for read/write compatibility.
/// Release review is still responsible for compatibility outside migrations.
pub fn data(layout: &crate::Layout, v: &crate::Version) -> io::Result<String> {
    let mut hash = Sha256::new();
    let mut journal = false;
    let mut sql = false;
    for (name, h) in index(layout, v)?.files {
        if let Some(key) = name.strip_prefix("node_modules/relavium/drizzle/") {
            journal |= key == "meta/_journal.json";
            sql |= key.ends_with(".sql");
            hash.update(key.as_bytes());
            hash.update([0]);
            hash.update(h.as_bytes());
        }
    }
    crate::require(sql && journal)?;
    Ok(hex::encode(hash.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use std::io::Cursor;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    const UNIX: &str = "aarch64-apple-darwin";
    const WINDOWS: &str = "x86_64-pc-windows-msvc";
    const VERSION: &str = "0.2.1";

    fn fixture(target: &str) -> Vec<(String, Vec<u8>)> {
        let mut items = vec![(INDEX.into(), Vec::new())];
        for name in [
            ENTRY,
            "sbom.json",
            "rust-sbom.json",
            "rust-notices.txt",
            "node_modules/relavium/LICENSE",
            "runtime/LICENSE",
            "build.json",
            "node_modules/relavium/package.json",
            &"a".repeat(180),
        ] {
            items.push((name.into(), b"data".to_vec()));
        }
        for name in ["launcher", "maintain", "runtime/Relavium"] {
            let ext = if target == WINDOWS { ".exe" } else { "" };
            items.push((format!("{name}{ext}"), b"executable".to_vec()));
        }
        let manifest = Manifest {
            protocol: 1,
            version: VERSION.into(),
            target: target.into(),
            files: items[1..]
                .iter()
                .map(|(name, data)| (name.clone(), hex::encode(Sha256::digest(data))))
                .collect(),
        };
        items[0].1 = serde_json::to_vec(&manifest).unwrap();
        items[0].1.push(b'\n');
        items
    }

    fn pack(target: &str, items: &[(String, Vec<u8>)]) -> Vec<u8> {
        pack_with_extensions(target, items, None)
    }

    fn pack_with_extensions(
        target: &str,
        items: &[(String, Vec<u8>)],
        extensions: Option<&[(&str, &[u8])]>,
    ) -> Vec<u8> {
        if target == WINDOWS {
            let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
            for (name, data) in items {
                zip.start_file(
                    format!("relavium/{name}"),
                    SimpleFileOptions::default()
                        // Match bundle.py's create_system = 3 on every build host.
                        // A DOS creator loses the signed inventory's Unix modes.
                        .system(zip::System::Unix)
                        .compression_method(zip::CompressionMethod::Deflated)
                        .unix_permissions(mode(name)),
                )
                .unwrap();
                zip.write_all(data).unwrap();
            }
            zip.finish().unwrap().into_inner()
        } else {
            let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
            for (name, data) in items {
                let full = format!("relavium/{name}");
                if full.len() > 100 {
                    let normal = [("path", full.as_bytes())];
                    tar.append_pax_extensions(extensions.unwrap_or(&normal).iter().copied())
                        .unwrap();
                }
                let mut header = tar::Header::new_ustar();
                header.set_size(data.len() as u64);
                header.set_mode(mode(name));
                tar.append_data(&mut header, &full[..full.len().min(100)], data.as_slice())
                    .unwrap();
            }
            tar.into_inner().unwrap().finish().unwrap()
        }
    }

    #[test]
    fn rejects_pax_overrides_and_unbounded_zip_members() -> io::Result<()> {
        let tmp = tempdir()?;
        let file = tmp.path().join("input");
        let items = fixture(UNIX);
        let hash = hex::encode(Sha256::digest(&items[0].1));
        let long = format!("relavium/{}", "a".repeat(180));
        for extensions in [
            vec![("path", b"short".as_slice())],
            vec![("path", &[b'x'; 1025])],
            vec![("path", &[b'x'; 189])],
            vec![("linkpath", long.as_bytes())],
            vec![("path", long.as_bytes()), ("path", long.as_bytes())],
        ] {
            let dest = tempdir()?;
            fs::write(&file, pack_with_extensions(UNIX, &items, Some(&extensions)))?;
            assert!(extract(&file, dest.path(), UNIX, VERSION, &hash).is_err());
        }
        let items = fixture(WINDOWS);
        let hash = hex::encode(Sha256::digest(&items[0].1));
        let mut zip = pack(WINDOWS, &items);
        // Make the local and central size agree but exceed the manifest cap.
        let central = zip.windows(4).position(|s| s == b"PK\x01\x02").unwrap();
        let excessive = ((MAX_MANIFEST + 1) as u32).to_le_bytes();
        zip[22..26].copy_from_slice(&excessive);
        zip[central + 24..central + 28].copy_from_slice(&excessive);
        let dest = tempdir()?;
        fs::write(&file, zip)?;
        assert!(extract(&file, dest.path(), WINDOWS, VERSION, &hash).is_err());
        assert!(!dest.path().join(ENTRY).exists());
        Ok(())
    }

    #[test]
    fn both_formats_survive_relocation_and_detect_changes() -> io::Result<()> {
        for target in [UNIX, WINDOWS] {
            let work = tempdir()?;
            let file = work.path().join("download");
            let items = fixture(target);
            fs::write(&file, pack(target, &items))?;
            let hash = hex::encode(Sha256::digest(&items[0].1));
            let dir = tempdir()?;
            extract(&file, dir.path(), target, VERSION, &hash)?;
            verify(dir.path(), target, VERSION, &hash)?;
            assert!(extract(&file, dir.path(), target, VERSION, &hash).is_err());
            assert!(verify(dir.path(), target, "0.2.2", &hash).is_err());
            let extra = dir.path().join("other");
            fs::write(&extra, b"other")?;
            assert!(verify(dir.path(), target, VERSION, &hash).is_err());
            fs::remove_file(&extra)?;
            fs::write(dir.path().join(ENTRY), b"altered")?;
            assert!(verify(dir.path(), target, VERSION, &hash).is_err());
        }
        Ok(())
    }

    #[test]
    fn refuses_truncation_untrusted_manifest_and_entry_mismatch() -> io::Result<()> {
        for target in [UNIX, WINDOWS] {
            let work = tempdir()?;
            let file = work.path().join("download");
            let mut items = fixture(target);
            let hash = hex::encode(Sha256::digest(&items[0].1));
            let rejects = |bytes: &[u8], expected: &str| -> io::Result<()> {
                fs::write(&file, bytes)?;
                let dir = tempdir()?;
                assert!(extract(&file, dir.path(), target, VERSION, expected).is_err());
                Ok(())
            };
            let good = pack(target, &items);
            rejects(&good[..good.len() - 3], &hash)?;
            rejects(&good, "unknown")?;
            rejects(&pack(target, &items[..items.len() - 1]), &hash)?;
            if target == UNIX {
                items.push(items[1].clone());
                rejects(&pack(target, &items), &hash)?;
                items.pop();
            } else {
                let mut changed = good.clone();
                changed[30] = b'X'; // Local filename no longer matches its directory record.
                rejects(&changed, &hash)?;
            }
            items[1].1.push(0);
            rejects(&pack(target, &items), &hash)?;
        }
        Ok(())
    }

    #[test]
    fn refuses_ambiguous_paths_and_expansion_before_writing() {
        for name in [
            "/etc",
            "a/b/",
            "a//b",
            "..",
            "a/./b",
            "a/../b",
            "A:foo",
            "a\\b",
            "a. ",
            "NUL",
            "aux.txt",
            "a/lPt8.txt",
            "c\0d",
            "ç",
        ] {
            assert!(!valid_path(name), "{name}");
        }
        for inserted in [
            "BUILD.json",
            "Runtime/child",
            "maintain/child",
            "files.json",
        ] {
            let mut doc: Manifest = serde_json::from_slice(&fixture(UNIX)[0].1).unwrap();
            doc.files.insert(inserted.to_string(), "0".repeat(64));
            let mut data = serde_json::to_vec(&doc).unwrap();
            data.push(b'\n');
            let hash = hex::encode(Sha256::digest(&data));
            let mut inventory = Inventory::new(UNIX, VERSION, &hash);
            assert!(inventory.accept_manifest(&data).is_err());
        }
        let mut inventory = Inventory::new(UNIX, VERSION, "");
        assert!(
            inventory
                .consume(INDEX, MAX_MANIFEST + 1, io::empty(), io::sink())
                .is_err()
        );
        inventory.remaining = 1;
        inventory
            .files
            .insert("a".into(), hex::encode(Sha256::digest(b"ab")));
        assert!(inventory.consume("a", 2, &b"ab"[..], io::sink()).is_err());
    }

    #[test]
    fn refuses_special_entries_and_changed_modes() -> io::Result<()> {
        for target in [UNIX, WINDOWS] {
            let dir = tempdir()?;
            let file = dir.path().join("archive");
            let items = fixture(target);
            let hash = hex::encode(Sha256::digest(&items[0].1));
            let mut bytes = pack(target, &items);
            if target == WINDOWS {
                let central = bytes.windows(4).position(|s| s == b"PK\x01\x02").unwrap();
                bytes[central + 40..central + 42].copy_from_slice(&0o120644u16.to_le_bytes());
            } else {
                let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
                let mut header = tar::Header::new_ustar();
                header.set_mode(0o644);
                header.set_entry_type(tar::EntryType::Link);
                header.set_size(items[0].1.len() as u64);
                tar.append_data(&mut header, "relavium/files.json", items[0].1.as_slice())?;
                bytes = tar.into_inner()?.finish()?;
            }
            fs::write(&file, bytes)?;
            let dest = tempdir()?;
            assert!(extract(&file, dest.path(), target, VERSION, &hash).is_err());
            assert!(fs::read_dir(dest.path())?.next().is_none());
            let mut inventory = Inventory::new(target, VERSION, &hash);
            assert!(
                inventory
                    .write(
                        dest.path(),
                        b"relavium/files.json",
                        items[0].1.len() as u64,
                        0o4644,
                        items[0].1.as_slice()
                    )
                    .is_err()
            );
        }
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn extracted_directories_are_private_and_checked_on_reuse() -> io::Result<()> {
        use std::os::unix::fs::PermissionsExt;
        let work = tempdir()?;
        let file = work.path().join("download");
        let items = fixture(UNIX);
        fs::write(&file, pack(UNIX, &items))?;
        let hash = hex::encode(Sha256::digest(&items[0].1));
        let dir = tempdir()?;
        extract(&file, dir.path(), UNIX, VERSION, &hash)?;
        let nested = dir.path().join("node_modules/relavium/dist");
        assert_eq!(nested.metadata()?.permissions().mode() & 0o777, 0o700);
        fs::set_permissions(&nested, fs::Permissions::from_mode(0o750))?;
        assert!(verify(dir.path(), UNIX, VERSION, &hash).is_err());
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn refuses_linked_and_replaced_files() -> io::Result<()> {
        let dir = tempdir()?;
        let file = dir.path().join("regular");
        let link = dir.path().join("link");
        fs::write(&file, b"data")?;
        std::os::unix::fs::symlink(&file, &link)?;
        assert!(inspect(&link).is_err());
        fs::remove_file(&link)?;
        fs::hard_link(&file, &link)?;
        assert!(inspect(&link).is_err());
        Ok(())
    }
}
