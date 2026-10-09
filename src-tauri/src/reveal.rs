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
