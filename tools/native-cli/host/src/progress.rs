//! Use stderr for terminal progress or an explicitly requested machine stream.
use std::io::{IsTerminal, stderr};
use std::sync::atomic::{AtomicBool, Ordering};

static MACHINE: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

/// For a staged CLI request the parent keeps stdin open. A byte or EOF
/// means the request was cancelled or the parent exited.
pub fn watch_parent() {
    use std::io::Read;
    MACHINE.store(true, Ordering::Release);
    std::thread::spawn(|| {
        let _ = std::io::stdin().read_exact(&mut [0]);
        STOP.store(true, Ordering::Release);
    });
}

pub fn checkpoint() -> std::io::Result<()> {
    if STOP.load(Ordering::Acquire) {
        return Err(std::io::Error::other("cancelled"));
    }
    Ok(())
}

static DISPLAY: AtomicBool = AtomicBool::new(false);

fn platform() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "macOS · Apple silicon",
        ("macos", "x86_64") => "macOS · Intel",
        ("windows", "aarch64") => "Windows · ARM64",
        ("windows", "x86_64") => "Windows · x64",
        ("linux", "aarch64") => "Linux · ARM64",
        ("linux", "x86_64") => "Linux · x64",
        _ => crate::TARGET,
    }
}

pub fn start() {
    if stderr().is_terminal() {
        DISPLAY.store(true, Ordering::Relaxed);
        eprintln!("Relavium · {} · Checking release…", platform());
    }
}

pub fn release(r: &crate::channel::Release) {
    if DISPLAY.load(Ordering::Relaxed) {
        eprintln!(
            "Relavium {} · {:.1} MB · {}",
            r.version,
            r.bytes as f64 / 1e6,
            DEST
        );
    }
}

pub fn transferred(before: u64, after: u64, total: u64) {
    if total == 0 {
        return;
    }
    let step = (total - after) * 10 / total;
    if MACHINE.load(Ordering::Acquire) && step > (total - before) * 10 / total {
        eprintln!("{}", serde_json::json!({"progress":step*10}));
    }
    if DISPLAY.load(Ordering::Relaxed) && step > (total - before) * 10 / total {
        eprint!("\rReceiving package · {:>3}%", step * 10);
        if after == 0 {
            eprintln!("\nVerifying package and testing Relavium…");
        }
    }
}

pub const DEST: &str = if cfg!(windows) {
    r"%LOCALAPPDATA%\Relavium\bin\relavium.exe"
} else {
    "~/.local/bin/relavium"
};

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    #[test]
    fn parent_exit_and_cancellation_stop_the_transfer() {
        if std::env::var_os("TEST_UPDATE_PARENT").is_some() {
            checkpoint().unwrap();
            watch_parent();
            transferred(10, 10, 10);
            transferred(10, 9, 10);
            transferred(9, 0, 10);
            let deadline = Instant::now() + Duration::from_secs(5);
            while checkpoint().is_ok() {
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(5));
            }
            assert_eq!(
                crate::delivery::reason(&checkpoint().unwrap_err()),
                "cancelled"
            );
            return;
        }
        for explicit in [true, false] {
            let mut child = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "progress::tests::parent_exit_and_cancellation_stop_the_transfer",
                    "--nocapture",
                ])
                .env("TEST_UPDATE_PARENT", "1")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            let mut input = child.stdin.take().unwrap();
            if explicit {
                input.write_all(b"!").unwrap();
            } else {
                drop(input);
            }
            let output = child.wait_with_output().unwrap();
            assert!(output.status.success());
            assert_eq!(
                String::from_utf8(output.stderr)
                    .unwrap()
                    .lines()
                    .collect::<Vec<_>>(),
                [r#"{"progress":10}"#, r#"{"progress":100}"#]
            );
        }
    }

    #[test]
    fn installer_uses_a_platform_label() {
        assert!(!platform().contains('-'));
    }
}
