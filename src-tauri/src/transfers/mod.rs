//! Files the app fetches for reading (and, later, for playing): over https, by byte ranges, or
//! from a torrent. This layer moves bytes only. What a file is (a comic archive, a PDF, a video)
//! is for whoever reads it, through [`ByteSource::read_at`] or the local API's Range route.
//!
//! Every source can be read anywhere before it's complete: the bytes asked for are fetched
//! first, and the rest fills in behind.

mod http;
mod source;
mod torrent;

pub use http::{check_download_url, HttpSource, HttpSourceOptions};
pub use source::{ByteSource, FileSource, Progress, SourceReader, TransferError};
pub use torrent::{TorrentEngine, TorrentFileInfo, TorrentFileSource, TorrentLocation, TorrentOptions, TorrentTransfer};
