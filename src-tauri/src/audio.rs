use crate::error::AppError;
use serde::Serialize;
use std::process::Command;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub kind: AudioDeviceKind,
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioDeviceKind {
    Microphone,
    System,
}

pub fn list_audio_devices() -> Result<Vec<AudioDevice>, AppError> {
    let output = Command::new("pactl")
        .args(["list", "short", "sources"])
        .output()
        .map_err(|error| AppError::Audio(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Audio(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    let default_source = Command::new("pactl")
        .args(["get-default-source"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned());

    let mut devices = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut fields = line.split('\t');
        let Some(id) = fields.next() else { continue };
        let Some(name) = fields.next() else { continue };
        let is_system = name.ends_with(".monitor");
        devices.push(AudioDevice {
            id: name.to_owned(),
            name: fields.next().unwrap_or(name).to_owned(),
            kind: if is_system {
                AudioDeviceKind::System
            } else {
                AudioDeviceKind::Microphone
            },
            is_default: default_source.as_deref() == Some(name) || id == "*",
        });
    }

    Ok(devices)
}
