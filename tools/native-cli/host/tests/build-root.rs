include!("../build.rs");

#[test]
fn a_release_build_requires_a_nonempty_regular_pin() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("1.root.json");
    assert!(release_pin(&path, "release").is_err());
    assert!(release_pin(&path, "debug")?.is_empty());
    fs::write(&path, [])?;
    assert!(release_pin(&path, "release").is_err());
    fs::write(&path, vec![0; 65537])?;
    assert!(release_pin(&path, "release").is_err());
    fs::write(&path, b"fixture")?;
    assert_eq!(release_pin(&path, "release")?, b"fixture");
    #[cfg(unix)]
    {
        let alias = dir.path().join("alias");
        std::os::unix::fs::symlink(&path, &alias)?;
        assert!(release_pin(&alias, "release").is_err());
    }
    Ok(())
}
