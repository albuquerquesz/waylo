mod audio;
mod capture;
mod commands;
mod error;
mod hyprland;
mod media;
mod media_server;
pub mod runtime;
mod state;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // WebKitGTK starts its media process before the recording command is
    // invoked. Configure host GStreamer plugins up front so WebKit can find
    // appsrc/appsink and the recorder can find pipewiresrc/x264enc alike.
    media::configure_gstreamer_plugin_path();

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("screen_recorder=info")),
        )
        .with_target(false)
        .init();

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

    let result = tauri::Builder::default()
        .manage(AppState::default())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window.set_focusable(true)?;
                window.set_always_on_top(true)?;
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
            commands::start_recording,
            commands::start_runtime_recording,
            commands::pause_recording,
            commands::pause_runtime_recording,
            commands::resume_recording,
            commands::resume_runtime_recording,
            commands::stop_recording,
            commands::stop_runtime_recording,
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
            commands::save_exported_video,
            commands::write_exported_video_to_path,
            commands::save_project_file,
            commands::save_project_file_named,
            commands::load_current_project_file,
            commands::open_project_file_at_path,
            commands::list_project_files,
            commands::sample_hyprland_cursor,
        ])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        eprintln!("Screen Recorder failed to start: {error}");
    }
}
