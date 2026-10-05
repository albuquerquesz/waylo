use std::sync::Mutex;
use tauri::{LogicalSize, PhysicalPosition, State, Window};

const POPOVER_HEIGHT: f64 = 540.0;
#[derive(Default)]
pub struct HudWindowState(Mutex<Option<f64>>);

fn layout(
    current_y: i32,
    current_height: u32,
    scale: f64,
    work_top: i32,
    work_height: u32,
    open: bool,
    compact_height: f64,
) -> (f64, i32) {
    let height = (if open {
        POPOVER_HEIGHT.max(compact_height)
    } else {
        compact_height
    })
    .min(work_height as f64 / scale);
    let physical_height = (height * scale).round() as i32;
    let bottom = current_y.saturating_add(current_height as i32);
    let y =
        (bottom - physical_height).clamp(work_top, work_top + work_height as i32 - physical_height);
    (height, y)
}

#[tauri::command]
pub fn resize_hud_popover(
    window: Window,
    state: State<HudWindowState>,
    open: bool,
) -> Result<f64, String> {
    if window.label() != "main" {
        return Err("Only the recorder HUD can resize its popovers".into());
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("The recorder monitor is unavailable")?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let current_height = size.height as f64 / scale;
    let mut compact = state
        .0
        .lock()
        .map_err(|_| "Recorder window state lock poisoned")?;
    let compact_height = if open {
        *compact.get_or_insert(current_height)
    } else if let Some(height) = compact.take() {
        height
    } else {
        return Ok(current_height);
    };
    let work = monitor.work_area();
    let (height, y) = layout(
        position.y,
        size.height,
        scale,
        work.position.y,
        work.size.height,
        open,
        compact_height,
    );
    window
        .set_size(LogicalSize::new(size.width as f64 / scale, height))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(position.x, y))
        .map_err(|e| e.to_string())?;
    Ok(height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expansion_and_collapse_keep_the_bar_stationary() {
        assert_eq!(layout(920, 160, 1.0, 32, 1048, true, 160.0), (540.0, 540));
        assert_eq!(layout(540, 540, 1.0, 32, 1048, false, 160.0), (160.0, 920));
    }

    #[test]
    fn respects_hidpi_and_negative_monitor_coordinates() {
        assert_eq!(
            layout(-320, 320, 2.0, -2160, 2160, true, 160.0),
            (540.0, -1080)
        );
    }

    #[test]
    fn fits_short_work_areas_and_windows_near_the_top() {
        assert_eq!(layout(32, 160, 1.0, 32, 380, true, 160.0), (380.0, 32));
        assert_eq!(layout(40, 160, 1.0, 32, 1048, true, 160.0), (540.0, 32));
    }
    #[test]
    fn restores_the_effective_native_minimum_height() {
        assert_eq!(layout(540, 540, 1.0, 0, 1080, false, 200.0), (200.0, 880));
        assert_eq!(layout(880, 200, 1.0, 0, 1080, true, 200.0), (540.0, 540));
    }
}
