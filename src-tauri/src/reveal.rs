use crate::error::AppError;
use std::path::{Path, PathBuf};

fn reveal_target(path: &Path) -> Result<(url::Url, PathBuf), AppError> {
    if !path.is_file() {
        return Err(AppError::ArtifactInvalid(
            "exported file does not exist".to_owned(),
        ));
    }
    let path = path.canonicalize()?;
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Window("file has no parent directory".to_owned()))?
        .to_path_buf();
    let uri = url::Url::from_file_path(&path)
        .map_err(|_| AppError::Window("invalid exported file path".to_owned()))?;
    Ok((uri, parent))
}

pub async fn reveal_in_folder(path: &Path) -> Result<(), AppError> {
    let (uri, parent) = reveal_target(path)?;
    if show_item(&uri).await.is_ok() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || open_directory(&parent))
        .await
        .map_err(|error| AppError::Window(error.to_string()))?
}

fn open_directory(parent: &Path) -> Result<(), AppError> {
    let status = std::process::Command::new("xdg-open")
        .arg(parent)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(AppError::Window(
            "failed to open export directory".to_owned(),
        ))
    }
}

async fn show_item(uri: &url::Url) -> Result<(), ashpd::zbus::Error> {
    let connection = ashpd::zbus::Connection::session().await?;
    let proxy = ashpd::zbus::Proxy::new(
        &connection,
        "org.freedesktop.FileManager1",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1",
    )
    .await?;
    let _: () = proxy.call("ShowItems", &(vec![uri.as_str()], "")).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::reveal_target;

    #[tokio::test]
    #[ignore = "opens file manager in live desktop session"]
    async fn desktop_reveals_existing_export() {
        let path = std::env::var("WAYLO_REVEAL_TEST_FILE")
            .expect("set WAYLO_REVEAL_TEST_FILE to an existing export");
        super::reveal_in_folder(std::path::Path::new(&path))
            .await
            .unwrap();
    }

    #[test]
    #[ignore = "opens file manager in live desktop session"]
    fn desktop_reveals_directory_with_fallback() {
        let path = std::env::var("WAYLO_REVEAL_TEST_FILE")
            .expect("set WAYLO_REVEAL_TEST_FILE to an existing export");
        let (_, parent) = reveal_target(std::path::Path::new(&path)).unwrap();
        super::open_directory(&parent).unwrap();
    }

    #[test]
    fn resolves_and_encodes_export_path() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("export with spaces #1.mp4");
        std::fs::write(&path, b"video").unwrap();
        let (uri, parent) = reveal_target(&path).unwrap();
        assert!(uri.as_str().ends_with("export%20with%20spaces%20%231.mp4"));
        assert_eq!(parent, directory.path().canonicalize().unwrap());
    }

    #[test]
    fn rejects_missing_files_and_directories() {
        let directory = tempfile::tempdir().unwrap();
        assert!(reveal_target(&directory.path().join("missing.mp4")).is_err());
        assert!(reveal_target(directory.path()).is_err());
    }
}
