use std::fs::{self, File, OpenOptions};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;

use tauri::{AppHandle, Emitter, Manager};
use wayland_client::protocol::{wl_registry, wl_seat};
use wayland_client::{delegate_noop, Connection, Dispatch, QueueHandle};

use crate::state::AppState;

mod protocol {
    pub mod vicinae_hotkey {
        use wayland_client;
        use wayland_client::protocol::*;

        pub mod __interfaces {
            use wayland_client::protocol::__interfaces::*;
            wayland_scanner::generate_interfaces!("./protocols/vicinae-hotkey-v1.xml");
        }

        use self::__interfaces::*;
        wayland_scanner::generate_client_code!("./protocols/vicinae-hotkey-v1.xml");
    }
}

use protocol::vicinae_hotkey::{vicinae_hotkey_manager_v1, vicinae_hotkey_v1};

const APP_ID: &str = "dev.waylo.shortcuts";
const PRINT_KEYSYM: u32 = 0xff61; // XKB_KEY_Print
const R_KEYSYM: u32 = 0x72; // XKB_KEY_r, with Ctrl+Shift modifiers
const RECORDING_TOGGLE_EVENT: &str = "waylo://recording-toggle-pending";
const SERVICE_LOCK_FILE_NAME: &str = "waylo-resident-shortcuts.lock";
const LEGACY_LOCK_FILE_NAME: &str = "pico-screenshot-shortcuts.lock";
const DESKTOP_FILE_NAME: &str = "dev.pico.screenshot-shortcuts.desktop";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShortcutAction {
    FullScreen,
    Area,
    ToggleRecording,
}

struct ShortcutState {
    app: AppHandle,
    executable: PathBuf,
    manager: Option<vicinae_hotkey_manager_v1::VicinaeHotkeyManagerV1>,
    hotkeys: Vec<(vicinae_hotkey_v1::VicinaeHotkeyV1, ShortcutAction)>,
    legacy_screenshot_daemon_running: bool,
}

pub fn start_background_service(app: AppHandle) {
    let spawn_result = thread::Builder::new()
        .name("waylo-wayland-shortcuts".into())
        .spawn(move || {
            if let Err(error) = run_service(app) {
                eprintln!("Waylo shortcuts: {error}");
                notify("Waylo shortcuts unavailable", &error.to_string());
            }
        });

    if let Err(error) = spawn_result {
        notify(
            "Waylo shortcuts unavailable",
            &format!("Could not start the Wayland shortcut listener: {error}"),
        );
    }
}

fn run_service(app: AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let Some(_lock) = acquire_service_lock()? else {
        return Ok(());
    };

    let executable = application_executable()?;
    let connection = Connection::connect_to_env()?;
    let mut event_queue = connection.new_event_queue();
    let queue_handle = event_queue.handle();
    let mut state = ShortcutState {
        app,
        executable: executable.clone(),
        manager: None,
        hotkeys: Vec::with_capacity(3),
        legacy_screenshot_daemon_running: legacy_screenshot_daemon_is_running().unwrap_or(false),
    };

    connection.display().get_registry(&queue_handle, ());
    event_queue.roundtrip(&mut state)?;

    if state.manager.is_none() {
        return Err("the compositor does not advertise the native global-hotkey protocol; Hyprland 0.56 or newer is required".into());
    }

    if !is_build_artifact(&executable) {
        if let Err(error) = install_autostart(&executable) {
            notify(
                "Waylo shortcuts",
                &format!("Could not enable Waylo at login: {error}"),
            );
        }
    }

    loop {
        event_queue.blocking_dispatch(&mut state)?;
    }
}

impl Dispatch<wl_registry::WlRegistry, ()> for ShortcutState {
    fn event(
        state: &mut Self,
        registry: &wl_registry::WlRegistry,
        event: wl_registry::Event,
        _: &(),
        _: &Connection,
        queue_handle: &QueueHandle<Self>,
    ) {
        let wl_registry::Event::Global {
            name, interface, ..
        } = event
        else {
            return;
        };

        if interface != "vicinae_hotkey_manager_v1" || state.manager.is_some() {
            return;
        }

        let manager = registry.bind::<vicinae_hotkey_manager_v1::VicinaeHotkeyManagerV1, _, _>(
            name,
            1,
            queue_handle,
            (),
        );

        let actions: &[ShortcutAction] = if state.legacy_screenshot_daemon_running {
            // A daemon from a previous Waylo version may remain alive until logout.
            // Let it retain the screenshot bindings while this process adds recording.
            &[ShortcutAction::ToggleRecording]
        } else {
            &[
                ShortcutAction::FullScreen,
                ShortcutAction::Area,
                ShortcutAction::ToggleRecording,
            ]
        };

        let mut hotkeys = Vec::with_capacity(actions.len());
        for action in actions {
            let (keysym, modifiers) = binding_for(*action);
            let hotkey = manager.bind(
                keysym,
                modifiers,
                None::<&wl_seat::WlSeat>,
                APP_ID.into(),
                shortcut_description(*action).into(),
                queue_handle,
                *action,
            );
            hotkeys.push((hotkey, *action));
        }

        state.manager = Some(manager);
        state.hotkeys.extend(hotkeys);
    }
}

fn binding_for(action: ShortcutAction) -> (u32, vicinae_hotkey_manager_v1::Modifiers) {
    let ctrl = vicinae_hotkey_manager_v1::Modifiers::Ctrl;
    match action {
        ShortcutAction::FullScreen => (PRINT_KEYSYM, ctrl),
        ShortcutAction::Area => (
            PRINT_KEYSYM,
            ctrl | vicinae_hotkey_manager_v1::Modifiers::Shift,
        ),
        ShortcutAction::ToggleRecording => {
            (R_KEYSYM, ctrl | vicinae_hotkey_manager_v1::Modifiers::Shift)
        }
    }
}

fn shortcut_label(action: ShortcutAction) -> &'static str {
    match action {
        ShortcutAction::FullScreen => "Ctrl+Print",
        ShortcutAction::Area => "Ctrl+Shift+Print",
        ShortcutAction::ToggleRecording => "Ctrl+Shift+R",
    }
}

fn shortcut_description(action: ShortcutAction) -> &'static str {
    match action {
        ShortcutAction::FullScreen => "Capture the full screen",
        ShortcutAction::Area => "Capture a selected area",
        ShortcutAction::ToggleRecording => "Start or stop screen recording",
    }
}

delegate_noop!(ShortcutState: ignore vicinae_hotkey_manager_v1::VicinaeHotkeyManagerV1);

impl Dispatch<vicinae_hotkey_v1::VicinaeHotkeyV1, ShortcutAction> for ShortcutState {
    fn event(
        state: &mut Self,
        hotkey: &vicinae_hotkey_v1::VicinaeHotkeyV1,
        event: vicinae_hotkey_v1::Event,
        action: &ShortcutAction,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            vicinae_hotkey_v1::Event::Bound => {
                eprintln!("Waylo registered the {} shortcut", shortcut_label(*action));
            }
            vicinae_hotkey_v1::Event::Pressed { .. } => match action {
                ShortcutAction::FullScreen | ShortcutAction::Area => {
                    launch_screenshot(&state.executable, *action);
                }
                ShortcutAction::ToggleRecording => queue_recording_toggle(&state.app),
            },
            vicinae_hotkey_v1::Event::Denied { reason, message } => {
                hotkey.destroy();
                eprintln!(
                    "Waylo could not register {}: {reason:?} {message}",
                    shortcut_label(*action)
                );
                let detail = if message.is_empty() {
                    format!(
                        "{} was denied ({reason:?}). Check for a conflicting binding.",
                        shortcut_label(*action)
                    )
                } else {
                    format!("{}: {message} ({reason:?})", shortcut_label(*action))
                };
                notify("Waylo shortcut unavailable", &detail);
            }
            vicinae_hotkey_v1::Event::Revoked { reason, message } => {
                hotkey.destroy();
                eprintln!(
                    "Hyprland revoked Waylo's {} shortcut: {reason:?} {message}",
                    shortcut_label(*action)
                );
                let detail = if message.is_empty() {
                    format!("{} was revoked ({reason:?}).", shortcut_label(*action))
                } else {
                    format!("{}: {message} ({reason:?})", shortcut_label(*action))
                };
                notify("Waylo shortcut revoked", &detail);
            }
            vicinae_hotkey_v1::Event::Released { .. } => {}
        }
    }
}

pub fn queue_recording_toggle(app: &AppHandle) {
    crate::tray::show_recorder(app);
    crate::tray::mark_recording_action_pending(app);

    let state = app.state::<AppState>();
    let _ = state.pending_recording_toggles.fetch_update(
        std::sync::atomic::Ordering::AcqRel,
        std::sync::atomic::Ordering::Acquire,
        |count| Some(count.saturating_add(1)),
    );
    let _ = app.emit_to("main", RECORDING_TOGGLE_EVENT, ());
}

pub fn launch_screenshot(executable: &Path, action: ShortcutAction) {
    let mut command = Command::new(executable);
    command.arg("screenshot");
    if matches!(action, ShortcutAction::Area) {
        command.arg("--area");
    }

    if let Err(error) = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        notify(
            "Waylo screenshot failed to start",
            &format!("Could not launch Waylo: {error}"),
        );
    }
}

fn acquire_service_lock() -> io::Result<Option<File>> {
    let Some(runtime_dir) = runtime_dir() else {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "XDG_RUNTIME_DIR is unavailable",
        ));
    };
    acquire_lock_file(&runtime_dir.join(SERVICE_LOCK_FILE_NAME))
}

fn legacy_screenshot_daemon_is_running() -> io::Result<bool> {
    let Some(runtime_dir) = runtime_dir() else {
        return Ok(false);
    };
    let lock_file = open_lock_file(&runtime_dir.join(LEGACY_LOCK_FILE_NAME))?;
    let result = unsafe { libc::flock(lock_file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if result == 0 {
        let _ = unsafe { libc::flock(lock_file.as_raw_fd(), libc::LOCK_UN) };
        Ok(false)
    } else {
        let error = io::Error::last_os_error();
        if error.kind() == io::ErrorKind::WouldBlock {
            Ok(true)
        } else {
            Err(error)
        }
    }
}

fn acquire_lock_file(path: &Path) -> io::Result<Option<File>> {
    let file = open_lock_file(path)?;
    let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if result == 0 {
        Ok(Some(file))
    } else {
        let error = io::Error::last_os_error();
        if error.kind() == io::ErrorKind::WouldBlock {
            Ok(None)
        } else {
            Err(error)
        }
    }
}

fn open_lock_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .open(path)
}

fn runtime_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

pub fn application_executable() -> io::Result<PathBuf> {
    let path = if let Some(appimage) = std::env::var_os("APPIMAGE") {
        PathBuf::from(appimage)
    } else {
        std::env::current_exe()?
    };
    if path.is_absolute() {
        Ok(path)
    } else {
        std::env::current_dir().map(|directory| directory.join(path))
    }
}

fn is_build_artifact(path: &Path) -> bool {
    path.components()
        .any(|component| component.as_os_str() == "target")
}

fn install_autostart(executable: &Path) -> io::Result<()> {
    let config_home = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .map(|home| home.join(".config"))
        })
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "XDG config directory is unavailable",
            )
        })?;
    install_autostart_entry(&config_home.join("autostart"), executable)
}

fn install_autostart_entry(autostart_dir: &Path, executable: &Path) -> io::Result<()> {
    let executable_text = executable.to_string_lossy();
    if executable_text.contains('=') || executable_text.chars().any(char::is_control) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Waylo's executable path cannot be represented in a desktop entry",
        ));
    }

    fs::create_dir_all(autostart_dir)?;
    let desktop_file = autostart_dir.join(DESKTOP_FILE_NAME);
    let contents = format!(
        "[Desktop Entry]\nType=Application\nName=Waylo\nComment=Start Waylo in the background with its capture shortcuts\nExec={}\nTerminal=false\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\nX-Waylo-Autostart=true\n",
        desktop_exec_argument(executable)
    );

    let mut file = match OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o644)
        .open(&desktop_file)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            let existing = fs::read_to_string(&desktop_file)?;
            if !is_waylo_managed_autostart(&existing) {
                return Ok(());
            }
            OpenOptions::new()
                .write(true)
                .truncate(true)
                .open(desktop_file)?
        }
        Err(error) => return Err(error),
    };
    use std::io::Write;
    file.write_all(contents.as_bytes())
}

fn is_waylo_managed_autostart(contents: &str) -> bool {
    contents.contains("X-Waylo-Autostart=true\n")
        || (contents.contains("Name=Waylo Screenshot Shortcuts\n")
            && contents.contains("Comment=Enable Waylo screenshot shortcuts in Hyprland\n")
            && contents
                .lines()
                .any(|line| line.starts_with("Exec=") && line.ends_with(" --shortcut-daemon")))
        || contents.contains("X-Pico-Autostart=true\n")
        || (contents.contains("Name=Pico Screenshot Shortcuts\n")
            && contents.contains("Comment=Enable Pico screenshot shortcuts in Hyprland\n")
            && contents
                .lines()
                .any(|line| line.starts_with("Exec=") && line.ends_with(" --shortcut-daemon")))
}

fn desktop_exec_argument(path: &Path) -> String {
    let escaped = path
        .to_string_lossy()
        .replace('\\', r"\\\\")
        .replace('"', r#"\""#)
        .replace('`', r"\`")
        .replace('$', r"\$")
        .replace('%', "%%");
    format!("\"{escaped}\"")
}

fn notify(summary: &str, body: &str) {
    let _ = Command::new("notify-send")
        .args(["--app-name=Waylo", summary, body])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

#[cfg(test)]
mod tests {
    use super::{
        binding_for, desktop_exec_argument, is_build_artifact, is_waylo_managed_autostart,
        ShortcutAction,
    };
    use std::path::Path;

    #[test]
    fn shortcuts_match_the_three_global_actions() {
        let ctrl = super::vicinae_hotkey_manager_v1::Modifiers::Ctrl;
        let shift = super::vicinae_hotkey_manager_v1::Modifiers::Shift;

        assert_eq!(binding_for(ShortcutAction::FullScreen), (0xff61, ctrl));
        assert_eq!(binding_for(ShortcutAction::Area), (0xff61, ctrl | shift));
        assert_eq!(
            binding_for(ShortcutAction::ToggleRecording),
            (0x72, ctrl | shift)
        );
    }

    #[test]
    fn desktop_entry_escapes_paths_with_spaces_and_field_codes() {
        assert_eq!(
            desktop_exec_argument(Path::new("/home/user/Waylo % build/AppImage")),
            "\"/home/user/Waylo %% build/AppImage\""
        );
    }

    #[test]
    fn desktop_entry_escapes_reserved_exec_characters() {
        let escaped = desktop_exec_argument(Path::new("/opt/a\\b\"%`$"));
        assert!(escaped.starts_with('"') && escaped.ends_with('"'));
        assert!(escaped.contains(r"\\\\"));
        assert!(escaped.contains(r#"\""#));
        assert!(escaped.contains("%%"));
        assert!(escaped.contains(r"\`"));
        assert!(escaped.contains(r"\$"));
    }

    #[test]
    fn auto_start_migrates_only_generated_entries() {
        let previous_entry = "[Desktop Entry]\nType=Application\nName=Pico Screenshot Shortcuts\nComment=Enable Pico screenshot shortcuts in Hyprland\nExec=\"/opt/Pico\" --shortcut-daemon\n";
        assert!(is_waylo_managed_autostart(previous_entry));
        assert!(is_waylo_managed_autostart(
            "[Desktop Entry]\nName=Pico\nX-Pico-Autostart=true\n"
        ));
        assert!(is_waylo_managed_autostart(
            "[Desktop Entry]\nName=Waylo\nX-Waylo-Autostart=true\n"
        ));
        assert!(!is_waylo_managed_autostart("user-edited entry\n"));
    }

    #[test]
    fn autostart_entry_is_created_and_existing_custom_content_is_preserved() {
        let temp_dir = std::env::temp_dir().join(format!(
            "waylo-autostart-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let desktop_file = temp_dir.join(super::DESKTOP_FILE_NAME);

        super::install_autostart_entry(&temp_dir, Path::new("/opt/Waylo AppImage")).unwrap();
        let generated_entry = std::fs::read_to_string(&desktop_file).unwrap();
        assert!(generated_entry.contains("Name=Waylo\n"));
        assert!(generated_entry.contains("Exec=\"/opt/Waylo AppImage\"\n"));
        assert!(!generated_entry.contains("--shortcut-daemon"));

        std::fs::write(&desktop_file, "user-edited entry\n").unwrap();
        super::install_autostart_entry(&temp_dir, Path::new("/usr/bin/waylo")).unwrap();
        assert_eq!(
            std::fs::read_to_string(&desktop_file).unwrap(),
            "user-edited entry\n"
        );

        std::fs::write(
            &desktop_file,
            "[Desktop Entry]\nType=Application\nName=Waylo Screenshot Shortcuts\nComment=Enable Waylo screenshot shortcuts in Hyprland\nExec=\"/old/Waylo\" --shortcut-daemon\n",
        )
        .unwrap();
        super::install_autostart_entry(&temp_dir, Path::new("/new/Waylo")).unwrap();
        let migrated_entry = std::fs::read_to_string(&desktop_file).unwrap();
        assert!(migrated_entry.contains("Name=Waylo\n"));
        assert!(migrated_entry.contains("Exec=\"/new/Waylo\"\n"));

        std::fs::remove_file(desktop_file).unwrap();
        std::fs::remove_dir(temp_dir).unwrap();
    }

    #[test]
    fn cargo_target_paths_do_not_get_registered_for_autostart() {
        assert!(is_build_artifact(Path::new("/project/target/release/waylo")));
        assert!(!is_build_artifact(Path::new("/usr/bin/waylo")));
    }
}
