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

pub fn start() {
    if stderr().is_terminal() {
        DISPLAY.store(true, Ordering::Relaxed);
        eprintln!("Relavium · {} · Checking release…", crate::TARGET);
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
