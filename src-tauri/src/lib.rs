mod audio;
mod capture;
mod commands;
mod cursor_buttons;
mod error;
mod hyprland;
mod hud_window;
mod logging;
mod media;
mod media_server;
pub mod runtime;
mod reveal;
mod screenshot;
mod screenshot_clipboard;
mod screenshot_frame;
mod screenshot_publication;
#[cfg(target_os = "linux")]
mod screenshot_shortcuts;
mod state;
mod touchpad_tap;
mod wallpaper_backup;
#[cfg(target_os = "linux")]
mod tray;
mod web_capture;
mod webcam;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cli_mode = match screenshot::parse_cli(&std::env::args().collect::<Vec<_>>()) {
        Ok(mode) => mode,
        Err(error) => {
            eprintln!("{error}");
            return;
        }
    };
    // WebKitGTK starts its media process before the recording command is
    // invoked. Configure host GStreamer plugins up front so WebKit can find
    // appsrc/appsink and the recorder can find pipewiresrc/x264enc alike.
    media::configure_gstreamer_plugin_path();

    logging::init(cli_mode.is_some());

    if cli_mode.is_none() {
        if let Ok(recordings_dir) = capture::recording_directory(None) {
            match runtime::recovery::scan(&recordings_dir) {
                Ok(candidates) if !candidates.is_empty() => {
                    tracing::warn!(
                        count = candidates.len(),
                        "incomplete recording sessions are available for recovery"
                    );
                }
                Ok(_) => {}
                Err(error) => {
                    tracing::warn!(%error, "could not scan recording recovery data at startup");
                }
            }
        }
    }

    let mut builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    if cli_mode.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|arg| arg == "recorder" || arg == "--recorder") {
                tray::show_recorder(app);
            }
            if args.iter().any(|arg| arg == "editor" || arg == "--editor") {
                let _ = commands::open_editor_window(
                    app.clone(),
                    app.state::<AppState>(),
                    None,
                );
            }
        }));
    }

    let result = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(web_capture::WebCaptureState::default())
        .manage(hud_window::HudWindowState::default())
        .on_window_event(|window, event| {
            if window.label() == "web-capture" && matches!(event, tauri::WindowEvent::Destroyed) {
                let state = window
                    .state::<web_capture::WebCaptureState>()
                    .inner()
                    .clone();
                tauri::async_runtime::spawn(async move {
                    state.cancel().await;
                });
            }
        })
        .setup(move |app| {
            if let Some(mode) = cli_mode {
                if let Some(window) = app.get_webview_window("main") {
                    window.hide()?;
                }
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || match screenshot::capture(mode) {
                    Ok(result) => {
                        if let Err(toast_error) =
                            screenshot::open_toast(&handle, &result.original_path)
                        {
                            eprintln!("Could not open screenshot toast: {toast_error}");
                            if let Err(error) =
                                screenshot::open_editor(&handle, &result.original_path)
                            {
                                eprintln!("Could not open screenshot editor: {error}");
                                handle.exit(1);
                            }
                        }
                    }
                    Err(error) => {
                        eprintln!("Screenshot failed: {error}");
                        handle.exit(1);
                    }
                });
                return Ok(());
            }

            #[cfg(target_os = "linux")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    window.set_focusable(true)?;
                    window.set_always_on_top(true)?;
                }
                if let Err(error) = tray::initialize(app.handle()) {
                    eprintln!("Waylo could not initialize its system tray: {error}");
                    tray::notify(
                        "Waylo tray unavailable",
                        &format!("Could not initialize the panel icon: {error}"),
                    );
                }
                screenshot_shortcuts::start_background_service(app.handle().clone());
                if std::env::args().any(|arg| arg == "editor" || arg == "--editor") {
                    let _ = commands::open_editor_window(
                        app.handle().clone(),
                        app.state::<AppState>(),
                        None,
                    );
                }
            }

            #[cfg(not(target_os = "linux"))]
            if let Some(window) = app.get_webview_window("main") {
                window.set_focusable(true)?;
                window.set_always_on_top(true)?;
                window.show()?;
                window.set_focus()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform,
            commands::focus_hyprland_window,
            commands::get_capture_capabilities,
            commands::get_runtime_capabilities,
            commands::get_recordings_directory,
            commands::get_local_media_url,
            commands::list_audio_devices,
            commands::get_recording_status,
            commands::take_pending_recording_toggles,
            commands::set_tray_recording_status,
            commands::start_recording,
            commands::start_runtime_recording,
            commands::pause_recording,
            commands::pause_runtime_recording,
            commands::resume_recording,
            commands::resume_runtime_recording,
            commands::stop_recording,
            commands::get_lost_audio_sources,
            commands::stop_runtime_recording,
            commands::release_failed_recording,
            commands::get_log_file_path,
            commands::cancel_recording,
            commands::cancel_runtime_recording,
            commands::get_runtime_recording_session,
            commands::scan_recording_recovery,
            commands::recover_recording,
            commands::discard_recording_recovery,
            commands::validate_recording_artifact,
            commands::open_editor_window,
            commands::set_current_video_path,
            commands::get_current_video_path,
            commands::get_current_project_path,
            commands::set_current_recording_session,
            commands::get_current_recording_session,
            commands::get_video_audio_fallback_paths,
            commands::delete_recording_file,
            commands::select_region,
            commands::get_cursor_telemetry,
            commands::reveal_in_folder,
            commands::open_export_stream,
            commands::write_export_stream_chunk,
            commands::close_export_stream,
            commands::finalize_exported_video,
            commands::discard_exported_temp,
            commands::save_exported_video,
            commands::write_exported_video_to_path,
            commands::save_project_file,
            commands::save_project_file_named,
            commands::load_current_project_file,
            commands::open_project_file_at_path,
            commands::list_project_files,
            commands::sample_hyprland_cursor,
            hud_window::resize_hud_popover,
            commands::dismiss_screenshot_toast,
            commands::load_screenshot_document,
            commands::save_screenshot_document,
            commands::copy_screenshot_background,
            commands::copy_screenshot_png,
            commands::replace_copied_screenshot_png,
            commands::export_screenshot_png,
            commands::prepare_screenshot_png,
            commands::start_web_capture,
            commands::open_web_recapture,
            commands::get_web_capture_request,
            commands::capture_web_page,
            commands::cancel_web_capture,
        ])
        .build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                tauri::async_runtime::block_on(
                    handle.state::<web_capture::WebCaptureState>().cancel(),
                );
            }
        }),
        Err(error) => eprintln!("Waylo failed to start: {error}"),
    }
}
