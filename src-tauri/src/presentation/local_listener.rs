//! The local API's socket, which can be opened again on the same port.
//!
//! iOS closes the sockets of an app it suspends: the server would keep waiting on a dead one, and
//! the page would reach nothing until the app is started again.

use std::{io, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::Notify,
};

const RETRY: Duration = Duration::from_millis(250);

pub struct LocalListener {
    address: SocketAddr,
    /// None while it has to be opened again.
    listener: Option<TcpListener>,
    reopen: Arc<Notify>,
}

impl LocalListener {
    /// Opens a new socket whenever `reopen` is notified, or when the current one fails.
    pub fn new(listener: std::net::TcpListener, reopen: Arc<Notify>) -> io::Result<Self> {
        Ok(Self {
            address: listener.local_addr()?,
            listener: Some(TcpListener::from_std(listener)?),
            reopen,
        })
    }
}

/// The connection failed, not the socket that listens.
fn is_connection_error(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::ConnectionReset
    )
}

impl axum::serve::Listener for LocalListener {
    type Io = TcpStream;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let Some(listener) = &self.listener else {
                match TcpListener::bind(self.address).await {
                    Ok(listener) => self.listener = Some(listener),
                    Err(error) => {
                        eprintln!("REST API could not reopen {}: {error}", self.address);
                        tokio::time::sleep(RETRY).await;
                    }
                }
                continue;
            };
            let accepted = tokio::select! {
                accepted = listener.accept() => Some(accepted),
                () = self.reopen.notified() => None,
            };
            match accepted {
                Some(Ok(connection)) => return connection,
                Some(Err(error)) if is_connection_error(&error) => {}
                Some(Err(error)) => {
                    eprintln!("REST API listener error, reopening: {error}");
                    self.listener = None;
                    tokio::time::sleep(RETRY).await;
                }
                // Dropped before binding: the port must be free.
                None => self.listener = None,
            }
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        Ok(self.address)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn answers(address: SocketAddr) -> bool {
        let ask = async {
            let mut stream = TcpStream::connect(address).await?;
            stream
                .write_all(b"GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
                .await?;
            let mut answer = String::new();
            stream.read_to_string(&mut answer).await?;
            io::Result::Ok(answer.ends_with("here"))
        };
        matches!(tokio::time::timeout(Duration::from_secs(5), ask).await, Ok(Ok(true)))
    }

    #[test]
    fn answers_on_the_same_port_after_reopening() {
        tauri::async_runtime::block_on(async {
            let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            socket.set_nonblocking(true).unwrap();
            let address = socket.local_addr().unwrap();
            let reopen = Arc::new(Notify::new());
            let listener = LocalListener::new(socket, reopen.clone()).unwrap();
            let app = axum::Router::new().route("/", axum::routing::get(|| async { "here" }));
            tauri::async_runtime::spawn(async move { axum::serve(listener, app).await });

            assert!(answers(address).await);
            for _ in 0..3 {
                reopen.notify_one();
                tokio::time::sleep(Duration::from_millis(50)).await;
                assert!(answers(address).await);
            }
        });
    }

    #[test]
    fn opens_again_without_a_socket() {
        tauri::async_runtime::block_on(async {
            let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            socket.set_nonblocking(true).unwrap();
            let address = socket.local_addr().unwrap();
            let mut listener = LocalListener::new(socket, Arc::new(Notify::new())).unwrap();
            // As after a failed accept.
            listener.listener = None;
            let app = axum::Router::new().route("/", axum::routing::get(|| async { "here" }));
            tauri::async_runtime::spawn(async move { axum::serve(listener, app).await });

            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(answers(address).await);
        });
    }
}
