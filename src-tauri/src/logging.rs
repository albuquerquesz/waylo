//! Process logging. Everything goes to stderr (the journal under systemd) and,
//! for the main app, to a persistent file. journald rate-limits noisy user
//! units, so the file is the reliable record of a failed recording.

use std::fs::{self, File, OpenOptions};
use std::path::PathBuf;
use std::sync::Mutex;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{fmt, EnvFilter, Layer};

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

pub fn log_directory() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/state"))
        })?;
    Some(base.join("waylo"))
}

pub fn log_file_path() -> Option<PathBuf> {
    log_directory().map(|directory| directory.join("waylo.log"))
}

fn open_log_file() -> Option<File> {
    let path = log_file_path()?;
    fs::create_dir_all(path.parent()?).ok()?;
    // Keep one previous generation; rotating at startup is enough for an
    // app whose sessions rarely produce megabytes of logs.
    if fs::metadata(&path).is_ok_and(|metadata| metadata.len() > MAX_LOG_BYTES) {
        let _ = fs::rename(&path, path.with_extension("log.1"));
    }
    OpenOptions::new().create(true).append(true).open(path).ok()
}

fn env_filter() -> EnvFilter {
    EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("waylo=info"))
}

pub fn init(cli_mode: bool) {
    let stderr_layer = fmt::layer()
        .with_target(false)
        .with_writer(std::io::stderr)
        .with_filter(env_filter());
    // CLI invocations (screenshot shortcuts) are short-lived and frequent;
    // keep their output out of the app log.
    let file_layer = (!cli_mode).then(open_log_file).flatten().map(|file| {
        fmt::layer()
            .with_target(false)
            .with_ansi(false)
            .with_thread_names(true)
            .with_writer(Mutex::new(file))
            .with_filter(env_filter())
    });
    tracing_subscriber::registry()
        .with(stderr_layer)
        .with(file_layer)
        .init();
    if let Some(path) = file_layer_path(cli_mode) {
        tracing::info!(
            version = env!("CARGO_PKG_VERSION"),
            log_file = %path.display(),
            "waylo started"
        );
    }
}

fn file_layer_path(cli_mode: bool) -> Option<PathBuf> {
    (!cli_mode).then(log_file_path).flatten()
}
