use std::{fmt, fs::File, path::Path, sync::Arc};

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

/// A file already on disk (a finished download, a chapter saved before).
pub struct FileSource {
    file: File,
    len: u64,
}

impl FileSource {
    pub fn open(path: &Path) -> Result<Self, TransferError> {
        let file = File::open(path).map_err(|error| TransferError::Failed(error.to_string()))?;
        let len = file.metadata().map_err(|error| TransferError::Failed(error.to_string()))?.len();
        Ok(Self { file, len })
    }
}

impl ByteSource for FileSource {
    fn len(&self) -> u64 {
        self.len
    }

    fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, TransferError> {
        if offset >= self.len {
            return Ok(0);
        }
        let want = ((self.len - offset) as usize).min(buf.len());
        let mut done = 0;
        while done < want {
            let read = read_file_at(&self.file, &mut buf[done..want], offset + done as u64)
                .map_err(|error| TransferError::Failed(error.to_string()))?;
            if read == 0 {
                break;
            }
            done += read;
        }
        Ok(done)
    }

    fn progress(&self) -> Progress {
        Progress { downloaded: self.len, total: self.len, complete: true }
    }
}

#[cfg(unix)]
fn read_file_at(file: &File, buf: &mut [u8], offset: u64) -> std::io::Result<usize> {
    std::os::unix::fs::FileExt::read_at(file, buf, offset)
}

#[cfg(windows)]
fn read_file_at(file: &File, buf: &mut [u8], offset: u64) -> std::io::Result<usize> {
    std::os::windows::fs::FileExt::seek_read(file, buf, offset)
}

/// Bytes already in memory (tests, small files).
impl ByteSource for Vec<u8> {
    fn len(&self) -> u64 {
        self.as_slice().len() as u64
    }

    fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, TransferError> {
        let start = (offset as usize).min(self.as_slice().len());
        let read = (self.as_slice().len() - start).min(buf.len());
        buf[..read].copy_from_slice(&self[start..start + read]);
        Ok(read)
    }

    fn progress(&self) -> Progress {
        let len = self.as_slice().len() as u64;
        Progress { downloaded: len, total: len, complete: true }
    }
}

/// `std::io::Read + Seek` over a source, for archive readers that want a file. Clones read the
/// same source from their own position.
#[derive(Clone)]
pub struct SourceReader {
    source: Arc<dyn ByteSource>,
    position: u64,
}

impl SourceReader {
    pub fn new(source: Arc<dyn ByteSource>) -> Self {
        Self { source, position: 0 }
    }
}

impl std::io::Read for SourceReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self
            .source
            .read_at(self.position, buf)
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        self.position += read as u64;
        Ok(read)
    }
}

impl std::io::Seek for SourceReader {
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
