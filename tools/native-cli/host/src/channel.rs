//! Only consume bytes already authenticated as a target by the TUF verifier.
use crate::{TARGET, Version, require, trust, valid_hash};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Error};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Channel {
    protocol: u32,
    target: String,
    pub stable: String,
    lines: BTreeMap<String, String>,
    releases: Vec<Release>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Release {
    pub version: String,
    pub archive: String,
    pub bytes: u64,
    pub expanded: u64,
    pub sha256: String,
    pub manifest: String,
    pub data: String,
    pub notes: String,
    pub min_launcher: u32,
}

pub fn number(version: &str) -> io::Result<semver::Version> {
    semver::Version::parse(version).map_err(Error::other)
}

fn line(version: &str) -> io::Result<String> {
    let n = number(version)?;
    Ok(format!("{}.{}", n.major, n.minor))
}

impl Release {
    pub fn identity(&self) -> Version {
        Version {
            version: self.version.clone(),
            manifest: self.manifest.clone(),
        }
    }

    fn validate(&self) -> io::Result<()> {
        self.identity().validate()?;
        let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
        require(self.archive == format!("relavium-{}-{TARGET}.{ext}", self.version)
            && (1..=128<<20).contains(&self.bytes)
            && (1..=512<<20).contains(&self.expanded)
            && valid_hash(&self.sha256) && valid_hash(&self.data)
            && self.min_launcher > 0 && self.notes.chars().count() <= 240
            && !self.notes.chars().any(|c| c.is_control() || matches!(c, '\u{061c}'|'\u{200b}'..='\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')))
    }
}

impl Channel {
    pub fn verified(repo: &trust::Verified) -> io::Result<Self> {
        let c = Self::parse(repo.channel())?;
        for r in &c.releases {
            repo.authorize_target(&r.archive, &r.sha256, r.bytes)?;
        }
        Ok(c)
    }

    fn parse(bytes: &[u8]) -> io::Result<Self> {
        require(bytes.len() <= 1 << 20)?;
        let c: Channel = serde_json::from_slice(bytes)?;
        require(c.protocol == 1 && c.target == TARGET && c.releases.len() <= 1024)?;
        let mut unique = BTreeSet::new();
        for r in &c.releases {
            r.validate()?;
            require(unique.insert(&r.version))?;
        }
        c.find(&c.stable)?;
        for (key, value) in &c.lines {
            require(line(&c.find(value)?.version)? == *key)?;
        }
        require(c.recommended(&c.stable)? == Some(c.stable.as_str()))?;
        Ok(c)
    }

    pub fn find(&self, version: &str) -> io::Result<&Release> {
        self.releases
            .iter()
            .find(|r| r.version == version)
            .ok_or_else(|| Error::other("withdrawn"))
    }

    pub fn recommended(&self, current: &str) -> io::Result<Option<&str>> {
        Ok(self.lines.get(&line(current)?).map(String::as_str))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    fn channel() -> Value {
        let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
        let releases: Vec<_> = ["0.4.0","0.3.7"].into_iter().map(|v| json!({
            "version":v,"archive":format!("relavium-{v}-{TARGET}.{ext}"), "bytes":42,"expanded":100,
            "sha256":"d".repeat(64),"manifest":"e".repeat(64),"data":"f".repeat(64),"minLauncher":1,"notes":"Maintenance"
        })).collect();
        json!({"protocol":1,"target":TARGET,"stable":"0.4.0","lines":{"0.3":"0.3.7","0.4":"0.4.0"},"releases":releases})
    }
    fn parse(v: &Value) -> io::Result<Channel> {
        Channel::parse(&serde_json::to_vec(v)?)
    }
    #[test]
    fn a_minor_release_does_not_hide_a_supported_patch() {
        let c = parse(&channel()).unwrap();
        assert_eq!(c.recommended("0.3.2").unwrap(), Some("0.3.7"));
        assert_eq!(c.recommended("0.2.9").unwrap(), None);
        assert!(c.find("0.3.6").is_err());
    }
    #[test]
    fn ambiguous_or_inconsistent_descriptors_stop() {
        for (key, value) in [
            ("notes", json!("\u{1b}")),
            ("notes", json!("x".repeat(241))),
            ("bytes", json!(128 * 1024 * 1024 + 1)),
            ("expanded", json!(0)),
            ("manifest", json!("../")),
            ("archive", json!("unrelated")),
            ("minLauncher", json!(0)),
        ] {
            let mut v = channel();
            v["releases"][0][key] = value;
            assert!(parse(&v).is_err());
        }
        let mut v = channel();
        v["lines"]["0.3"] = json!("0.4.0");
        assert!(parse(&v).is_err());
        let mut v = channel();
        v["releases"][1] = v["releases"][0].clone();
        assert!(parse(&v).is_err());
    }
}
