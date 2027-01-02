use crate::error::AppError;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

/// Whether a bundled wallpaper path belongs to the current catalog (src/lib/wallpapers.ts).
fn is_current_wallpaper(path: &str) -> bool {
    let name = path.trim_start_matches("/wallpapers/");
    ["texture-", "photo-", "waylo-light.", "waylo-dark."]
        .iter()
        .any(|prefix| name.starts_with(prefix))
}

fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".bak");
    path.with_file_name(name)
}

/// The editors replace wallpapers that are no longer bundled and save on their own. Keeps one copy
/// of the project or capture as it was before the first of those saves.
pub fn keep_original_with_removed_wallpaper(path: &Path) -> Result<(), AppError> {
    let Ok(data) = fs::read(path) else {
        return Ok(());
    };
    let Ok(saved) = serde_json::from_slice::<Value>(&data) else {
        return Ok(());
    };
    let wallpaper = saved
        .pointer("/editor/wallpaper")
        .or_else(|| saved.pointer("/frame/background/src"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let backup = backup_path(path);
    if wallpaper.starts_with("/wallpapers/") && !is_current_wallpaper(wallpaper) && !backup.exists()
    {
        fs::write(backup, data)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn backup_of(content: &str) -> Option<String> {
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let path = dir.path().join("demo.project");
        fs::write(&path, content).expect("file should be written");
        keep_original_with_removed_wallpaper(&path).expect("backup should not fail");
        fs::read_to_string(dir.path().join("demo.project.bak")).ok()
    }

    #[test]
    fn copies_files_that_use_a_removed_wallpaper() {
        for content in [
            r#"{"editor":{"wallpaper":"/wallpapers/wallpaper10.jpg"}}"#,
            r#"{"frame":{"background":{"kind":"image","src":"/wallpapers/energy-17.jpg"}}}"#,
        ] {
            assert_eq!(backup_of(content).as_deref(), Some(content));
        }
    }

    #[test]
    fn leaves_other_files_alone() {
        for content in [
            r#"{"editor":{"wallpaper":"/wallpapers/texture-onyx.webp"}}"#,
            r#"{"editor":{"wallpaper":"/wallpapers/waylo-light.jpg"}}"#,
            r##"{"editor":{"wallpaper":"#00ff00"}}"##,
            r#"{"frame":{"background":{"kind":"image","src":"local:background-1.png"}}}"#,
            "not json",
        ] {
            assert_eq!(backup_of(content), None);
        }
    }

    #[test]
    fn never_replaces_the_first_copy() {
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let path = dir.path().join("demo.project");
        let backup = dir.path().join("demo.project.bak");
        fs::write(
            &path,
            r#"{"editor":{"wallpaper":"/wallpapers/levels.jpg"}}"#,
        )
        .unwrap();
        fs::write(&backup, "first").unwrap();
        keep_original_with_removed_wallpaper(&path).unwrap();
        assert_eq!(fs::read_to_string(backup).unwrap(), "first");
    }
}
