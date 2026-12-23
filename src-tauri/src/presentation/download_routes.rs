//! Downloads of chapters that plugins give as files (see `crate::downloads`): start, follow,
//! pause, remove, and read them while they run, as pages or as the file by byte range.

use std::{sync::Arc, time::Duration};

use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};

use super::{plugin_routes::installed_plugin, RestState};
use crate::{
    comic_files::PagesError,
    downloads::{DownloadRequest, DownloadStatus, TorrentNetwork},
    transfers::TransferError,
};

/// How long a request for pages waits for the file's index to arrive.
const PAGES_WAIT: Duration = Duration::from_secs(45);
/// At most this much per byte-range answer when the range is open-ended.
const MAX_RANGE_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct StartDownloadBody {
    #[serde(flatten)]
    pub request: DownloadRequest,
    /// Keep it for reading offline; otherwise it's only streamed for reading now.
    #[serde(default)]
    pub keep: bool,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DownloadPage {
    pub index: usize,
    pub name: String,
    /// Local address of the page's image.
    pub url: String,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DownloadPages {
    pub id: String,
    pub pages: Vec<DownloadPage>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSettings {
    pub torrent_network: TorrentNetwork,
}

fn not_found() -> (StatusCode, String) {
    (StatusCode::NOT_FOUND, "No such download".to_string())
}

fn pages_error(error: PagesError) -> (StatusCode, String) {
    match error {
        // Not ready (still arriving, paused, waiting for Wi-Fi): the reader tries again.
        PagesError::Transfer(TransferError::Stopped) => (StatusCode::CONFLICT, error.to_string()),
        PagesError::Transfer(_) => (StatusCode::SERVICE_UNAVAILABLE, error.to_string()),
        PagesError::Unsupported(_) => (StatusCode::UNSUPPORTED_MEDIA_TYPE, error.to_string()),
        PagesError::Damaged(_) => (StatusCode::UNPROCESSABLE_ENTITY, error.to_string()),
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, (StatusCode, String)> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))
}

/// Starts the download of a chapter (or finds the one already running).
#[utoipa::path(
    post,
    path = "/api/downloads",
    tag = "downloads",
    request_body = StartDownloadBody,
    responses(
        (status = 200, description = "The download", body = DownloadStatus),
        (status = 400, description = "The plugin isn't installed")
    )
)]
pub async fn start_download(
    State(state): State<RestState>,
    Json(body): Json<StartDownloadBody>,
) -> Result<Json<DownloadStatus>, (StatusCode, String)> {
    let (endpoint, config) = installed_plugin(&state, &body.request.plugin_id)?;
    let downloads = Arc::clone(&state.downloads);
    Ok(Json(blocking(move || downloads.start(body.request, endpoint, config, body.keep)).await?))
}

#[utoipa::path(get, path = "/api/downloads", tag = "downloads",
    responses((status = 200, description = "Every download", body = [DownloadStatus])))]
pub async fn list_downloads(State(state): State<RestState>) -> Json<Vec<DownloadStatus>> {
    Json(state.downloads.list())
}

#[utoipa::path(get, path = "/api/downloads/{id}", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses((status = 200, description = "The download", body = DownloadStatus), (status = 404, description = "No such download")))]
pub async fn download_status(
    State(state): State<RestState>,
    Path(id): Path<String>,
) -> Result<Json<DownloadStatus>, (StatusCode, String)> {
    state.downloads.status(&id).map(Json).ok_or_else(not_found)
}

#[utoipa::path(post, path = "/api/downloads/{id}/pause", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses((status = 200, description = "Paused", body = DownloadStatus), (status = 404, description = "No such download")))]
pub async fn pause_download(
    State(state): State<RestState>,
    Path(id): Path<String>,
) -> Result<Json<DownloadStatus>, (StatusCode, String)> {
    state.downloads.pause(&id).map(Json).ok_or_else(not_found)
}

/// Starts a paused, failed or waiting download again (asking its plugin again).
#[utoipa::path(post, path = "/api/downloads/{id}/resume", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses((status = 200, description = "Started again", body = DownloadStatus), (status = 404, description = "No such download")))]
pub async fn resume_download(
    State(state): State<RestState>,
    Path(id): Path<String>,
) -> Result<Json<DownloadStatus>, (StatusCode, String)> {
    let status = state.downloads.status(&id).ok_or_else(not_found)?;
    let (endpoint, config) = installed_plugin(&state, &status.request.plugin_id)?;
    let downloads = Arc::clone(&state.downloads);
    Ok(Json(blocking(move || downloads.start(status.request, endpoint, config, false)).await?))
}

/// Stops a download and deletes its files.
#[utoipa::path(delete, path = "/api/downloads/{id}", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses((status = 204, description = "Removed"), (status = 404, description = "No such download")))]
pub async fn remove_download(
    State(state): State<RestState>,
    Path(id): Path<String>,
) -> Result<StatusCode, (StatusCode, String)> {
    let downloads = Arc::clone(&state.downloads);
    if blocking(move || downloads.remove(&id)).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(not_found())
    }
}

/// The pages, once the file's index is here (waits for it a little).
#[utoipa::path(get, path = "/api/downloads/{id}/pages", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses(
        (status = 200, description = "Pages", body = DownloadPages),
        (status = 409, description = "Paused or waiting for Wi-Fi"),
        (status = 503, description = "Not here yet"),
        (status = 415, description = "Not a format the reader shows"),
        (status = 422, description = "Damaged, or the download failed")
    ))]
pub async fn download_pages(
    State(state): State<RestState>,
    Path(id): Path<String>,
) -> Result<Json<DownloadPages>, (StatusCode, String)> {
    let downloads = Arc::clone(&state.downloads);
    let lookup = id.clone();
    let pages = blocking(move || downloads.pages(&lookup, PAGES_WAIT)).await?.map_err(pages_error)?;
    let pages = pages
        .pages()
        .iter()
        .enumerate()
        .map(|(index, page)| DownloadPage {
            index,
            name: page.name.clone(),
            url: format!("/api/downloads/{id}/pages/{index}"),
        })
        .collect();
    Ok(Json(DownloadPages { id, pages }))
}

#[utoipa::path(get, path = "/api/downloads/{id}/pages/{index}", tag = "downloads",
    params(("id" = String, Path, description = "Download id"), ("index" = usize, Path, description = "Page, from 0")),
    responses((status = 200, description = "The page's image"), (status = 503, description = "Not here yet")))]
pub async fn download_page(
    State(state): State<RestState>,
    Path((id, index)): Path<(String, usize)>,
) -> Result<Response, (StatusCode, String)> {
    let downloads = Arc::clone(&state.downloads);
    let image = blocking(move || downloads.pages(&id, PAGES_WAIT).and_then(|pages| pages.read_page(index)))
        .await?
        .map_err(pages_error)?;
    Ok((
        [
            (header::CONTENT_TYPE, image.content_type.to_string()),
            (header::CACHE_CONTROL, "private, max-age=3600".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        ],
        image.bytes,
    )
        .into_response())
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` (one range) as (start, end inclusive).
fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    if spec.contains(',') || len == 0 {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => {
            let count: u64 = suffix.parse().ok()?;
            (len.saturating_sub(count.min(len)), len - 1)
        }
        (start, "") => {
            let start: u64 = start.parse().ok()?;
            (start, (start + MAX_RANGE_BYTES - 1).min(len - 1))
        }
        (start, end) => (start.parse().ok()?, end.parse::<u64>().ok()?.min(len - 1)),
    };
    (start <= end && start < len).then_some((start, end))
}

/// The download's file by byte range, as players want it (for videos, later).
#[utoipa::path(get, path = "/api/downloads/{id}/file", tag = "downloads",
    params(("id" = String, Path, description = "Download id")),
    responses(
        (status = 206, description = "Part of the file"),
        (status = 200, description = "The first part, when no range is asked"),
        (status = 416, description = "Range outside the file")
    ))]
pub async fn download_file(
    State(state): State<RestState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, String)> {
    let (source, name) = state.downloads.file(&id).ok_or_else(not_found)?;
    let len = source.len();
    let asked = headers.get(header::RANGE).and_then(|value| value.to_str().ok()).map(str::to_string);
    let (start, end, partial) = match asked {
        Some(value) => {
            let (start, end) = parse_range(&value, len).ok_or_else(|| {
                (StatusCode::RANGE_NOT_SATISFIABLE, format!("bytes */{len}"))
            })?;
            (start, end, true)
        }
        None => (0, len.min(MAX_RANGE_BYTES).saturating_sub(1), len > MAX_RANGE_BYTES),
    };
    let bytes = blocking(move || {
        let mut buf = vec![0; (end - start + 1) as usize];
        source.read_at(start, &mut buf).map(|read| {
            buf.truncate(read);
            buf
        })
    })
    .await?
    .map_err(|error| pages_error(PagesError::Transfer(error)))?;
    let content_type = mime_guess::from_path(&name).first_or_octet_stream().to_string();
    let mut response = Response::builder()
        .status(if partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_LENGTH, bytes.len());
    if partial {
        response = response.header(header::CONTENT_RANGE, format!("bytes {start}-{}/{len}", start + bytes.len() as u64 - 1));
    }
    response
        .body(Body::from(bytes))
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))
}

#[utoipa::path(get, path = "/api/downloads/settings", tag = "downloads",
    responses((status = 200, description = "Download settings", body = DownloadSettings)))]
pub async fn download_settings(State(state): State<RestState>) -> Json<DownloadSettings> {
    Json(DownloadSettings { torrent_network: state.downloads.torrent_network() })
}

#[utoipa::path(put, path = "/api/downloads/settings", tag = "downloads", request_body = DownloadSettings,
    responses((status = 200, description = "Saved", body = DownloadSettings)))]
pub async fn save_download_settings(
    State(state): State<RestState>,
    Json(body): Json<DownloadSettings>,
) -> Result<Json<DownloadSettings>, (StatusCode, String)> {
    let downloads = Arc::clone(&state.downloads);
    blocking(move || downloads.set_torrent_network(body.torrent_network)).await?;
    Ok(Json(DownloadSettings { torrent_network: state.downloads.torrent_network() }))
}

#[cfg(test)]
mod tests {
    use super::parse_range;

    #[test]
    fn byte_ranges_like_players_send() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=990-5000", 1000), Some((990, 999)));
        assert_eq!(parse_range("bytes=0-", 100 * 1024 * 1024), Some((0, 4 * 1024 * 1024 - 1)));
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=5-1", 1000), None);
        assert_eq!(parse_range("bytes=0-1,5-9", 1000), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
    }
}
