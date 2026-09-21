use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_REQUEST_SIZE: usize = 16 * 1024;

/// WebKitGTK's media pipeline needs a real HTTP resource with byte-range
/// support. Tauri's asset protocol is fine for ordinary fetches, but it does
/// not provide the response semantics that an HTMLMediaElement expects for
/// local MP4 playback on all Linux/WebKit combinations.
#[derive(Clone, Default)]
pub struct MediaServer {
    inner: Arc<Mutex<Option<ServerHandle>>>,
}

#[derive(Clone)]
struct ServerHandle {
    port: u16,
    token: String,
}

#[derive(Debug)]
pub enum MediaServerError {
    Io(String),
    InvalidPath(String),
    NotFound(String),
}

impl std::fmt::Display for MediaServerError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(message) => write!(formatter, "{message}"),
            Self::InvalidPath(message) => write!(formatter, "{message}"),
            Self::NotFound(message) => write!(formatter, "{message}"),
        }
    }
}

impl std::error::Error for MediaServerError {}

impl From<io::Error> for MediaServerError {
    fn from(error: io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

impl MediaServer {
    pub fn url_for(&self, file_path: &str) -> Result<String, MediaServerError> {
        let canonical_path = canonical_media_path(file_path)?;
        let handle = self.ensure_started()?;

        Ok(format!(
            "http://127.0.0.1:{}/video?path={}&token={}",
            handle.port,
            percent_encode(canonical_path.to_string_lossy().as_bytes()),
            percent_encode(handle.token.as_bytes()),
        ))
    }

    fn ensure_started(&self) -> Result<ServerHandle, MediaServerError> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| MediaServerError::Io("media server state lock poisoned".to_owned()))?;

        if let Some(handle) = guard.as_ref() {
            return Ok(handle.clone());
        }

        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let port = listener.local_addr()?.port();
        let token = make_token(port);
        let thread_token = token.clone();

        thread::Builder::new()
            .name("screen-recorder-media".to_owned())
            .spawn(move || serve(listener, thread_token))
            .map_err(|error| MediaServerError::Io(error.to_string()))?;

        let handle = ServerHandle { port, token };
        *guard = Some(handle.clone());
        Ok(handle)
    }
}

fn canonical_media_path(file_path: &str) -> Result<PathBuf, MediaServerError> {
    let candidate = Path::new(file_path);
    if !candidate.is_absolute() {
        return Err(MediaServerError::InvalidPath(
            "local media paths must be absolute".to_owned(),
        ));
    }

    let canonical = fs::canonicalize(candidate).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            MediaServerError::NotFound(format!("media file does not exist: {file_path}"))
        } else {
            MediaServerError::Io(format!("could not resolve media path: {error}"))
        }
    })?;

    if !canonical.is_file() {
        return Err(MediaServerError::InvalidPath(
            "the local media path is not a regular file".to_owned(),
        ));
    }

    if !is_allowed_path(&canonical) {
        return Err(MediaServerError::InvalidPath(
            "the local media path is outside the application media scope".to_owned(),
        ));
    }

    Ok(canonical)
}

fn is_allowed_path(path: &Path) -> bool {
    let roots = [
        std::env::var_os("HOME").map(PathBuf::from),
        std::env::var_os("XDG_VIDEOS_DIR").map(PathBuf::from),
    ];

    roots.into_iter().flatten().any(|root| {
        fs::canonicalize(root)
            .map(|canonical_root| path.starts_with(canonical_root))
            .unwrap_or(false)
    })
}

fn make_token(port: u16) -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let process = u128::from(std::process::id());
    format!("{:032x}", timestamp ^ (process << 64) ^ u128::from(port))
}

fn serve(listener: TcpListener, token: String) {
    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let connection_token = token.clone();
                let _ = thread::Builder::new()
                    .name("screen-recorder-media-client".to_owned())
                    .spawn(move || handle_connection(stream, &connection_token));
            }
            Err(error) => {
                tracing::debug!(%error, "local media server accept failed");
            }
        }
    }
}

struct HttpRequest {
    method: String,
    target: String,
    range: Option<String>,
}

fn handle_connection(mut stream: TcpStream, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let request = match read_request(&mut stream) {
        Ok(Some(request)) => request,
        Ok(None) => return,
        Err(error) => {
            let _ = send_text_response(&mut stream, "400 Bad Request", "bad request");
            tracing::debug!(%error, "local media server rejected request");
            return;
        }
    };

    let (request_path, query) = split_target(&request.target);
    if request_path != "/video" {
        let _ = send_text_response(&mut stream, "404 Not Found", "not found");
        return;
    }

    let query = match parse_query(query) {
        Ok(query) => query,
        Err(_) => {
            let _ = send_text_response(&mut stream, "400 Bad Request", "bad query");
            return;
        }
    };

    if query.get("token").map(String::as_str) != Some(token) {
        let _ = send_text_response(&mut stream, "403 Forbidden", "forbidden");
        return;
    }

    if request.method == "OPTIONS" {
        let _ = send_response(
            &mut stream,
            "204 No Content",
            &[
                ("Access-Control-Allow-Origin", "*".to_owned()),
                ("Access-Control-Allow-Credentials", "false".to_owned()),
                (
                    "Access-Control-Allow-Methods",
                    "GET, HEAD, OPTIONS".to_owned(),
                ),
                ("Access-Control-Allow-Headers", "Range".to_owned()),
                ("Connection", "close".to_owned()),
            ],
            None,
        );
        return;
    }

    if request.method != "GET" && request.method != "HEAD" {
        let _ = send_response(
            &mut stream,
            "405 Method Not Allowed",
            &[
                ("Allow", "GET, HEAD, OPTIONS".to_owned()),
                ("Connection", "close".to_owned()),
            ],
            Some(b"method not allowed"),
        );
        return;
    }

    let Some(raw_path) = query.get("path") else {
        let _ = send_text_response(&mut stream, "400 Bad Request", "missing path");
        return;
    };
    let file_path = match canonical_media_path(raw_path) {
        Ok(path) => path,
        Err(MediaServerError::NotFound(_)) => {
            let _ = send_text_response(&mut stream, "404 Not Found", "not found");
            return;
        }
        Err(MediaServerError::InvalidPath(_)) => {
            let _ = send_text_response(&mut stream, "403 Forbidden", "forbidden");
            return;
        }
        Err(error) => {
            tracing::debug!(%error, "local media path could not be resolved");
            let _ = send_text_response(&mut stream, "500 Internal Server Error", "media error");
            return;
        }
    };

    let mut file = match File::open(&file_path) {
        Ok(file) => file,
        Err(_) => {
            let _ = send_text_response(&mut stream, "404 Not Found", "not found");
            return;
        }
    };
    let file_size = match file.metadata() {
        Ok(metadata) => metadata.len(),
        Err(_) => {
            let _ = send_text_response(&mut stream, "404 Not Found", "not found");
            return;
        }
    };

    let content_type = media_content_type(&file_path);
    let cors_headers = [
        ("Access-Control-Allow-Origin", "*".to_owned()),
        ("Access-Control-Allow-Credentials", "false".to_owned()),
        (
            "Access-Control-Expose-Headers",
            "Content-Range, Content-Length, Accept-Ranges".to_owned(),
        ),
        ("Accept-Ranges", "bytes".to_owned()),
        ("Cache-Control", "no-cache".to_owned()),
        ("Content-Type", content_type.to_owned()),
        ("Connection", "close".to_owned()),
    ];

    let byte_range = match request.range.as_deref() {
        Some(value) => match parse_byte_range(value, file_size) {
            Some(range) => Some(range),
            None => {
                let _ = send_response(
                    &mut stream,
                    "416 Range Not Satisfiable",
                    &[
                        ("Content-Range", format!("bytes */{file_size}")),
                        ("Connection", "close".to_owned()),
                    ],
                    None,
                );
                return;
            }
        },
        None => None,
    };

    let (status, start, end) = byte_range
        .map(|(start, end)| ("206 Partial Content", start, end))
        .unwrap_or_else(|| {
            if file_size == 0 {
                ("200 OK", 0, 0)
            } else {
                ("200 OK", 0, file_size - 1)
            }
        });
    let content_length = if file_size == 0 { 0 } else { end - start + 1 };

    let mut headers: Vec<(&str, String)> = cors_headers.into_iter().collect();
    headers.push(("Content-Length", content_length.to_string()));
    if status == "206 Partial Content" {
        headers.push(("Content-Range", format!("bytes {start}-{end}/{file_size}")));
    }

    if send_response(&mut stream, status, &headers, None).is_err()
        || request.method == "HEAD"
        || content_length == 0
    {
        return;
    }

    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }

    let mut limited = file.take(content_length);
    if let Err(error) = io::copy(&mut limited, &mut stream) {
        tracing::debug!(%error, "local media response ended early");
    }
}

fn read_request(stream: &mut TcpStream) -> io::Result<Option<HttpRequest>> {
    let mut request_bytes = Vec::with_capacity(1024);
    let mut chunk = [0_u8; 2048];

    loop {
        let read = stream.read(&mut chunk)?;
        if read == 0 {
            return Ok(None);
        }
        request_bytes.extend_from_slice(&chunk[..read]);
        if request_bytes.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
        if request_bytes.len() > MAX_REQUEST_SIZE {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "request headers are too large",
            ));
        }
    }

    let request = String::from_utf8_lossy(&request_bytes);
    let mut lines = request.split("\r\n");
    let Some(request_line) = lines.next() else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "missing request line",
        ));
    };
    let mut parts = request_line.split_whitespace();
    let Some(method) = parts.next() else {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "missing method"));
    };
    let Some(target) = parts.next() else {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "missing target"));
    };

    let mut range = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_owned());
            }
        }
    }

    Ok(Some(HttpRequest {
        method: method.to_ascii_uppercase(),
        target: target.to_owned(),
        range,
    }))
}

fn split_target(target: &str) -> (&str, &str) {
    target.split_once('?').unwrap_or((target, ""))
}

fn parse_query(query: &str) -> Result<std::collections::HashMap<String, String>, ()> {
    let mut values = std::collections::HashMap::new();
    for pair in query.split('&').filter(|pair| !pair.is_empty()) {
        let (raw_key, raw_value) = pair.split_once('=').unwrap_or((pair, ""));
        let key = percent_decode(raw_key).ok_or(())?;
        let value = percent_decode(raw_value).ok_or(())?;
        values.insert(key, value);
    }
    Ok(values)
}

fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;

    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                let high = hex_value(bytes[index + 1])?;
                let low = hex_value(bytes[index + 2])?;
                decoded.push(high << 4 | low);
                index += 3;
            }
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }

    String::from_utf8(decoded).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_encode(value: &[u8]) -> String {
    let mut encoded = String::with_capacity(value.len());
    for &byte in value {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push('%');
            encoded.push(char::from(b"0123456789ABCDEF"[(byte >> 4) as usize]));
            encoded.push(char::from(b"0123456789ABCDEF"[(byte & 0x0f) as usize]));
        }
    }
    encoded
}

fn parse_byte_range(value: &str, file_size: u64) -> Option<(u64, u64)> {
    if file_size == 0 {
        return None;
    }
    let value = value.trim();
    let range = value.strip_prefix("bytes=")?;
    if range.contains(',') {
        return None;
    }
    let (start, end) = range.split_once('-')?;

    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((file_size.saturating_sub(suffix), file_size - 1));
    }

    let start = start.parse::<u64>().ok()?;
    if start >= file_size {
        return None;
    }
    let end = if end.is_empty() {
        file_size - 1
    } else {
        end.parse::<u64>().ok()?.min(file_size - 1)
    };
    (end >= start).then_some((start, end))
}

fn media_content_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

fn send_text_response(stream: &mut TcpStream, status: &str, body: &str) -> io::Result<()> {
    send_response(
        stream,
        status,
        &[
            ("Content-Type", "text/plain; charset=utf-8".to_owned()),
            ("Content-Length", body.len().to_string()),
            ("Connection", "close".to_owned()),
        ],
        Some(body.as_bytes()),
    )
}

fn send_response(
    stream: &mut TcpStream,
    status: &str,
    headers: &[(&str, String)],
    body: Option<&[u8]>,
) -> io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\n")?;
    for (name, value) in headers {
        write!(stream, "{name}: {value}\r\n")?;
    }
    write!(stream, "\r\n")?;
    if let Some(body) = body {
        stream.write_all(body)?;
    }
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::{parse_byte_range, percent_decode, percent_encode};

    #[test]
    fn parses_full_open_and_suffix_ranges() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=-100", 1000), Some((900, 999)));
    }

    #[test]
    fn clamps_ranges_to_the_file_end() {
        assert_eq!(parse_byte_range("bytes=900-9999", 1000), Some((900, 999)));
    }

    #[test]
    fn rejects_empty_invalid_or_multi_ranges() {
        assert_eq!(parse_byte_range("bytes=", 1000), None);
        assert_eq!(parse_byte_range("bytes=1000-", 1000), None);
        assert_eq!(parse_byte_range("bytes=0-1,4-5", 1000), None);
        assert_eq!(parse_byte_range("bytes=-0", 1000), None);
    }

    #[test]
    fn encodes_and_decodes_media_paths_without_losing_unicode() {
        let path = "/home/test user/á capture.mp4";
        let encoded = percent_encode(path.as_bytes());
        assert_eq!(percent_decode(&encoded).as_deref(), Some(path));
    }
}
