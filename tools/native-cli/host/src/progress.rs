//! Optional human output. Never emit progress on the JSON channel or in a pipe.
use std::io::{IsTerminal, stderr};
use std::sync::atomic::{AtomicBool, Ordering};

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
    if DISPLAY.load(Ordering::Relaxed) {
        let step = (total - after) * 10 / total;
        if step > (total - before) * 10 / total {
            eprint!("\rReceiving package · {:>3}%", step * 10);
            if after == 0 {
                eprintln!("\nVerifying package and testing Relavium…");
            }
        }
    }
}

pub const DEST: &str = if cfg!(windows) {
    r"%LOCALAPPDATA%\Relavium\bin\relavium.exe"
} else {
    "~/.local/bin/relavium"
};
