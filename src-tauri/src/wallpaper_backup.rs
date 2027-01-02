use crate::error::AppError;
use serde_json::Value;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;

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

/// Writes the copy under a temporary name first, so an interrupted write never leaves a partial one.
fn write_backup(original: &Path, backup: &Path, data: &[u8]) -> io::Result<()> {
    let directory = original.parent().unwrap_or(Path::new("."));
    let mut temporary = NamedTempFile::new_in(directory)?;
    temporary.write_all(data)?;
    temporary
        .as_file()
        .set_permissions(fs::metadata(original)?.permissions())?;
    temporary.as_file().sync_all()?;
    temporary.persist(backup)?;
    // Some filesystems cannot sync a directory; the copy itself is already on disk.
    let _ = File::open(directory).and_then(|directory| directory.sync_all());
    Ok(())
}

/// The editors replace wallpapers that are no longer bundled and save on their own. Keeps one copy
/// of the project or capture as it was before the first of those saves. Callers must not replace
/// the original when this fails.
pub fn keep_original_with_removed_wallpaper(path: &Path) -> Result<(), AppError> {
    let data = match fs::read(path) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(AppError::BackupFailed(error.to_string())),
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
    if wallpaper.starts_with("/wallpapers/")
        && !is_current_wallpaper(wallpaper)
        && !backup.is_file()
    {
        write_backup(path, &backup, &data)
            .map_err(|error| AppError::BackupFailed(error.to_string()))?;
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

    #[test]
    fn keeps_the_original_when_the_copy_fails() {
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let path = dir.path().join("demo.waylo.json");
        let original = r#"{"frame":{"background":{"src":"/wallpapers/levels.jpg"}}}"#;
        fs::write(&path, original).unwrap();
        // A folder in the place of the copy makes its last step fail.
        fs::create_dir(dir.path().join("demo.waylo.json.bak")).unwrap();

        let result = crate::screenshot::save_document(&path, &serde_json::json!({ "version": 1 }));

        assert!(matches!(result, Err(AppError::BackupFailed(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn leaves_only_the_copy_next_to_the_original() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let path = dir.path().join("demo.project");
        fs::write(
            &path,
            r#"{"editor":{"wallpaper":"/wallpapers/levels.jpg"}}"#,
        )
        .unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        keep_original_with_removed_wallpaper(&path).unwrap();
        let backup = fs::metadata(dir.path().join("demo.project.bak")).unwrap();
        assert_eq!(backup.permissions().mode() & 0o777, 0o640);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
