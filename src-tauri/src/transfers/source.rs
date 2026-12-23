use std::fmt;

/// How much of a file is here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub downloaded: u64,
    pub total: u64,
    pub complete: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransferError {
    /// The address or the file isn't allowed (local host, too big...).
    Rejected(String),
    /// The server or the peers answered badly, or not at all.
    Failed(String),
    /// Paused, cancelled or waiting for a network the user allows.
    Stopped,
}

impl fmt::Display for TransferError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(reason) | Self::Failed(reason) => f.write_str(reason),
            Self::Stopped => f.write_str("The download is stopped"),
        }
    }
}

/// A file that can be read at any offset while it downloads. Reads block until their bytes are
/// here (fetching them first), so call them off the async runtime.
pub trait ByteSource: Send + Sync {
    fn len(&self) -> u64;
    /// Fills `buf` from `offset`; returns fewer bytes only at the end of the file.
    fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, TransferError>;
    fn progress(&self) -> Progress;
}

/// `std::io::Read + Seek` over a source, for archive readers that want a file.
pub struct SourceReader<'a> {
    source: &'a dyn ByteSource,
    position: u64,
}

impl<'a> SourceReader<'a> {
    pub fn new(source: &'a dyn ByteSource) -> Self {
        Self { source, position: 0 }
    }
}

impl std::io::Read for SourceReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self
            .source
            .read_at(self.position, buf)
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        self.position += read as u64;
        Ok(read)
    }
}

impl std::io::Seek for SourceReader<'_> {
    fn seek(&mut self, to: std::io::SeekFrom) -> std::io::Result<u64> {
        let len = self.source.len() as i128;
        let next = match to {
            std::io::SeekFrom::Start(offset) => offset as i128,
            std::io::SeekFrom::End(delta) => len + delta as i128,
            std::io::SeekFrom::Current(delta) => self.position as i128 + delta as i128,
        };
        if next < 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "seek before start"));
        }
        self.position = next as u64;
        Ok(self.position)
    }
}
