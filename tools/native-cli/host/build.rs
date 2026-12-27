use std::{env, fs, path::PathBuf};

fn main() {
    let target = env::var("TARGET").expect("cargo target");
    println!("cargo:rustc-env=RELAVIUM_TARGET={target}");
    println!("cargo:rerun-if-changed=build.rs");
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("cargo output"));
    if env::var_os("CARGO_FEATURE_LOCAL_FIXTURES").is_some() {
        // Disposable public pin for an isolated build. A normal build neither
        // reads this input nor links the resulting file.
        println!("cargo:rerun-if-env-changed=RELAVIUM_TEST_ROOT");
        let mut pin = Vec::new();
        if let Some(value) = env::var_os("RELAVIUM_TEST_ROOT") {
            let path = PathBuf::from(value);
            assert!(path.is_absolute() && path.file_name().is_some_and(|s| s == "1.root.json"));
            assert!(!path.to_string_lossy().contains(['\r', '\n']));
            println!("cargo:rerun-if-changed={}", path.display());
            let info = path.symlink_metadata().expect("test root metadata");
            assert!(info.is_file() && (1..=65536).contains(&info.len()));
            pin = fs::read(path).expect("read public test root");
        }
        fs::write(out.join("test-root.json"), pin).expect("embed public test root");
    } else {
        // Only a source-reviewed production root can enable ordinary builds.
        // No environment override, user preference or runtime path is consulted.
        let path = std::path::Path::new("production/1.root.json");
        println!("cargo:rerun-if-changed=production/1.root.json");
        let pin = match path.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Ok(info) if info.is_file() && (1..=65536).contains(&info.len()) => {
                fs::read(path).expect("public root")
            }
            _ => panic!("invalid production root"),
        };
        fs::write(out.join("release-root.json"), pin).expect("embed release public root");
    }
}
