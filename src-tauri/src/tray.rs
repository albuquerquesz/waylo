use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use crate::screenshot_shortcuts::{self, ShortcutAction};

const OPEN_ID: &str = "open-recorder";
const OPEN_EDITOR_ID: &str = "open-editor";
const RECORD_ID: &str = "toggle-recording";
const FULL_SCREEN_ID: &str = "screenshot-full-screen";
const AREA_ID: &str = "screenshot-area";
const WEB_ID: &str = "screenshot-web";
const QUIT_ID: &str = "quit";

#[derive(Clone)]
pub struct TrayMenuState {
    recording_item: MenuItem<Wry>,
    quit_item: MenuItem<Wry>,
    blocks_exit: Arc<AtomicBool>,
    blocks_record_toggle: Arc<AtomicBool>,
}

pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, OPEN_ID, "Abrir gravador", true, None::<&str>)?;
    let open_editor_item =
        MenuItem::with_id(app, OPEN_EDITOR_ID, "Abrir editor", true, None::<&str>)?;
    let recording_item = MenuItem::with_id(app, RECORD_ID, "Iniciar gravação", true, None::<&str>)?;
    let full_screen_item = MenuItem::with_id(
        app,
        FULL_SCREEN_ID,
        "Screenshot de tela inteira",
        true,
        None::<&str>,
    )?;
    let area_item = MenuItem::with_id(app, AREA_ID, "Screenshot de área", true, None::<&str>)?;
    let web_item = MenuItem::with_id(app, WEB_ID, "Capturar site", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, QUIT_ID, "Sair do Waylo", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &open_editor_item,
            &recording_item,
            &full_screen_item,
            &area_item,
            &web_item,
            &separator,
            &quit_item,
        ],
    )?;

    let menu_state = TrayMenuState {
        recording_item,
        quit_item,
        blocks_exit: Arc::new(AtomicBool::new(false)),
        blocks_record_toggle: Arc::new(AtomicBool::new(false)),
    };
    app.manage(menu_state.clone());

    let executable = screenshot_shortcuts::application_executable()?;
    let menu_state_for_events = menu_state.clone();
    let mut builder = TrayIconBuilder::with_id("waylo-tray")
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            OPEN_ID => show_recorder(app),
            OPEN_EDITOR_ID => {
                if let Err(error) = crate::commands::open_editor_window(
                    app.clone(),
                    app.state::<crate::state::AppState>(),
                    None,
                ) {
                    notify("Waylo", &error.to_string());
                }
            }
            RECORD_ID => {
                if !menu_state_for_events
                    .blocks_record_toggle
                    .load(Ordering::Acquire)
                {
                    screenshot_shortcuts::queue_recording_toggle(app);
                }
            }
            FULL_SCREEN_ID => {
                screenshot_shortcuts::launch_screenshot(&executable, ShortcutAction::FullScreen)
            }
            AREA_ID => screenshot_shortcuts::launch_screenshot(&executable, ShortcutAction::Area),
            WEB_ID => {
                if let Err(error) = crate::web_capture::open_window(app) {
                    notify("Waylo", &error);
                }
            }
            QUIT_ID => {
                if !menu_state_for_events.blocks_exit.load(Ordering::Acquire) {
                    app.exit(0);
                }
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn notify(summary: &str, body: &str) {
    use std::process::{Command, Stdio};

    let _ = Command::new("notify-send")
        .args(["--app-name=Waylo", summary, body])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

pub fn show_recorder(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Err(error) = window.show() {
        eprintln!("Could not show Waylo's recorder HUD: {error}");
        return;
    }
    let _ = window.set_focusable(true);
    let _ = window.set_always_on_top(true);
    if let Err(error) = window.set_focus() {
        eprintln!("Could not focus Waylo's recorder HUD: {error}");
    }
}

pub fn mark_recording_action_pending(app: &AppHandle) {
    let Some(state) = app.try_state::<TrayMenuState>() else {
        return;
    };
    state.blocks_exit.store(true, Ordering::Release);
    state.blocks_record_toggle.store(true, Ordering::Release);
    let _ = state.recording_item.set_text("Aguarde a gravação…");
    let _ = state.recording_item.set_enabled(false);
    let _ = state.quit_item.set_enabled(false);
}

pub fn set_recording_status(
    app: &AppHandle,
    recording: bool,
    busy: bool,
    finalizing: bool,
) -> Result<(), String> {
    let state = app
        .try_state::<TrayMenuState>()
        .ok_or_else(|| "Waylo's tray menu is not initialized".to_owned())?;
    let blocks_exit = recording || busy || finalizing;
    state.blocks_exit.store(blocks_exit, Ordering::Release);
    state
        .blocks_record_toggle
        .store(busy || finalizing, Ordering::Release);

    let label = if finalizing {
        "Finalizando gravação…"
    } else if busy {
        "Preparando gravação…"
    } else if recording {
        "Parar gravação"
    } else {
        "Iniciar gravação"
    };
    state
        .recording_item
        .set_text(label)
        .map_err(|error| error.to_string())?;
    state
        .recording_item
        .set_enabled(!busy && !finalizing)
        .map_err(|error| error.to_string())?;
    state
        .quit_item
        .set_enabled(!blocks_exit)
        .map_err(|error| error.to_string())?;
    Ok(())
}
