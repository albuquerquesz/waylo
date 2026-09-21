use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Command;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPosition {
    pub x: f64,
    pub y: f64,
    pub sampled_at_ms: u128,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub transform: u32,
    pub disabled: bool,
}

#[derive(Clone, Debug)]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub workspace_id: i32,
}

pub fn monitor_geometries() -> Result<Vec<MonitorGeometry>, AppError> {
    let output = Command::new("hyprctl")
        .args(["monitors", "-j"])
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    serde_json::from_slice(&output.stdout)
        .map_err(|error| AppError::Hyprland(format!("invalid monitors response: {error}")))
}

pub fn active_workspace_id() -> Result<i32, AppError> {
    let output = Command::new("hyprctl")
        .args(["activeworkspace", "-j"])
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    serde_json::from_slice::<Value>(&output.stdout)
        .ok()
        .and_then(|value| value.get("id").and_then(Value::as_i64))
        .map(|id| id as i32)
        .ok_or_else(|| AppError::Hyprland("invalid activeworkspace response".to_owned()))
}

pub fn window_geometries() -> Result<Vec<WindowGeometry>, AppError> {
    let output = Command::new("hyprctl")
        .args(["clients", "-j"])
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    let clients = serde_json::from_slice::<Vec<Value>>(&output.stdout)
        .map_err(|error| AppError::Hyprland(format!("invalid clients response: {error}")))?;
    Ok(clients
        .into_iter()
        .filter_map(|client| {
            let at = client.get("at")?.as_array()?;
            let size = client.get("size")?.as_array()?;
            let workspace_id = client.get("workspace")?.get("id")?.as_i64()? as i32;
            Some(WindowGeometry {
                x: at.first()?.as_i64()? as i32,
                y: at.get(1)?.as_i64()? as i32,
                width: size.first()?.as_f64()?.round() as u32,
                height: size.get(1)?.as_f64()?.round() as u32,
                workspace_id,
            })
        })
        .collect())
}

pub fn sample_cursor() -> Result<CursorPosition, AppError> {
    let output = Command::new("hyprctl")
        .arg("cursorpos")
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    let value = String::from_utf8_lossy(&output.stdout);
    let (x, y) = value
        .trim()
        .split_once(',')
        .ok_or_else(|| AppError::Hyprland("invalid cursorpos response".to_owned()))?;

    Ok(CursorPosition {
        x: x.trim().parse().map_err(|_| {
            AppError::Hyprland("invalid x coordinate in cursorpos response".to_owned())
        })?,
        y: y.trim().parse().map_err(|_| {
            AppError::Hyprland("invalid y coordinate in cursorpos response".to_owned())
        })?,
        sampled_at_ms: unix_time_ms(),
    })
}

pub fn focus_window_for_current_process() -> Result<(), AppError> {
    let output = Command::new("hyprctl")
        .args(["clients", "-j"])
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    let clients: Vec<Value> = serde_json::from_slice(&output.stdout)
        .map_err(|error| AppError::Hyprland(format!("invalid clients response: {error}")))?;
    let pid = std::process::id();
    let address = clients
        .iter()
        .find(|client| client.get("pid").and_then(Value::as_u64) == Some(pid as u64))
        .and_then(|client| client.get("address"))
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Hyprland("current application window was not found".to_owned()))?;
    let dispatcher = format!("hl.dsp.focus({{ window = 'address:{address}' }})");
    let result = Command::new("hyprctl")
        .args(["dispatch", &dispatcher])
        .output()
        .map_err(|error| AppError::Hyprland(error.to_string()))?;
    if !result.status.success() {
        return Err(AppError::Hyprland(
            String::from_utf8_lossy(&result.stderr).trim().to_owned(),
        ));
    }

    // The AppImage currently runs through XWayland. Tauri's undecorated window
    // hint removes client-side decorations, but Hyprland can still add its
    // compositor border to floating XWayland windows. Apply the properties
    // after focusing so the recorder HUD remains a clean overlay regardless of
    // the user's global border settings.
    for (property, value) in [("border_size", "0"), ("decorate", "false")] {
        let property_dispatcher =
            format!("hl.dsp.window.set_prop({{ prop = '{property}', value = '{value}' }})");
        let _ = Command::new("hyprctl")
            .args(["dispatch", &property_dispatcher])
            .output();
    }

    Ok(())
}

fn unix_time_ms() -> u128 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
