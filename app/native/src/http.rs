//! HTTP client for the yuzu server.
//!
//! The application's pages do not come from the server, so the webview is not
//! allowed to call it (CORS). The requests go through here instead.

use std::collections::BTreeMap;
use std::time::Duration;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};

pub use reqwest::Client;

/// A request, as the webview describes it. The body travels next to it.
#[derive(Deserialize)]
pub struct Request {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

#[derive(Serialize)]
struct ResponseHead {
    status: u16,
    headers: BTreeMap<String, String>,
}

/// Which addresses the application may call.
#[derive(Clone, Copy)]
pub struct Policy {
    pub allow_http: bool,
    /// Take the server's certificate without checking it. No weaker than plain HTTP, which
    /// the same builds accept: whoever sits on the network can read the access token.
    pub accept_any_certificate: bool,
}

impl Policy {
    /// Plain HTTP is for debug builds only (see ARCHITECTURE.md). On Android, where the
    /// authorities installed on the phone are out of reach, those builds also accept a
    /// certificate they cannot check: it is how they reach the self-signed HTTPS of make debug.
    pub fn of_this_build() -> Self {
        let allow_http = cfg!(debug_assertions) || cfg!(feature = "allow-http");
        Self { allow_http, accept_any_certificate: allow_http && cfg!(target_os = "android") }
    }

    fn check(&self, url: &reqwest::Url) -> Result<(), String> {
        match url.scheme() {
            "https" => {}
            "http" if self.allow_http => {}
            "http" => return Err("plain HTTP is not allowed in this build".into()),
            other => return Err(format!("unsupported address: {other}://")),
        }
        if !url.path().starts_with("/api/") {
            return Err("only the yuzu API can be called".into());
        }
        Ok(())
    }
}

/// Certificates are checked against the authorities the system trusts; on Android, against
/// the public ones built in the application (see Cargo.toml), unless the policy waives it.
pub fn client(policy: Policy) -> Result<Client, String> {
    Client::builder()
        .danger_accept_invalid_certs(policy.accept_any_certificate)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none()) // the token goes to the address typed, nowhere else
        .build()
        .map_err(|error| error.to_string())
}

/// Reads a request passed as percent-encoded JSON (what fits in an HTTP header).
pub fn parse_request(encoded: &str) -> Result<Request, String> {
    let json = percent_decode_str(encoded).decode_utf8().map_err(|error| error.to_string())?;
    serde_json::from_str(&json).map_err(|error| error.to_string())
}

/// Sends the request and returns the framed response (see `frame`).
/// An error means the server could not be reached.
pub async fn send(client: &Client, policy: Policy, request: Request, body: Vec<u8>) -> Result<Vec<u8>, String> {
    let url = reqwest::Url::parse(&request.url).map_err(|error| error.to_string())?;
    policy.check(&url)?;
    let method = reqwest::Method::from_bytes(request.method.as_bytes()).map_err(|error| error.to_string())?;

    let mut builder = client.request(method, url);
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }
    if !body.is_empty() {
        builder = builder.body(body);
    }
    let response = builder.send().await.map_err(|error| reason(&error))?;

    let head = ResponseHead {
        status: response.status().as_u16(),
        headers: response
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
            .collect(),
    };
    let body = response.bytes().await.map_err(|error| error.to_string())?;
    Ok(frame(&head, &body))
}

/// Why a request failed, down to its first cause: "error sending request" alone does not
/// tell a refused connection from an unknown name or a rejected certificate.
fn reason(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut cause = error.source();
    while let Some(inner) = cause {
        text = format!("{text}: {inner}");
        cause = inner.source();
    }
    text
}

/// One buffer for the whole response: the length of the head (4 bytes, little
/// endian), the head as JSON (status and headers), then the body.
fn frame(head: &ResponseHead, body: &[u8]) -> Vec<u8> {
    let head = serde_json::to_vec(head).expect("a status and strings always serialize");
    let mut framed = Vec::with_capacity(4 + head.len() + body.len());
    framed.extend_from_slice(&(head.len() as u32).to_le_bytes());
    framed.extend_from_slice(&head);
    framed.extend_from_slice(body);
    framed
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const HTTP_OK: Policy = Policy { allow_http: true, accept_any_certificate: false };

    fn request(method: &str, url: String) -> Request {
        Request { method: method.into(), url, headers: BTreeMap::new() }
    }

    fn unframe(framed: &[u8]) -> (serde_json::Value, &[u8]) {
        let length = u32::from_le_bytes(framed[..4].try_into().unwrap()) as usize;
        (serde_json::from_slice(&framed[4..4 + length]).unwrap(), &framed[4 + length..])
    }

    /// A server that answers one request with `response` and returns what it received.
    async fn serve_once(response: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let received = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut text = String::new();
            let mut buffer = [0u8; 4096];
            // the test requests are short: headers, then a body announced by Content-Length
            loop {
                let count = socket.read(&mut buffer).await.unwrap();
                text.push_str(&String::from_utf8_lossy(&buffer[..count]));
                if let Some(end) = text.find("\r\n\r\n") {
                    let length = text
                        .lines()
                        .find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length: ")?.parse::<usize>().ok())
                        .unwrap_or(0);
                    if text.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            socket.write_all(response.as_bytes()).await.unwrap();
            text
        });
        (address, received)
    }

    #[tokio::test]
    async fn sends_method_headers_and_body_and_frames_the_response() {
        let (address, received) =
            serve_once("HTTP/1.1 200 OK\r\nETag: \"v2\"\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello").await;
        let mut put = request("PUT", format!("{address}/api/files/abc"));
        put.headers.insert("If-Match".into(), "\"v1\"".into());
        put.headers.insert("Authorization".into(), "Bearer token".into());

        let framed = send(&client(HTTP_OK).unwrap(), HTTP_OK, put, b"cipher".to_vec()).await.unwrap();
        let (head, body) = unframe(&framed);
        assert_eq!(head["status"], 200);
        assert_eq!(head["headers"]["etag"], "\"v2\"");
        assert_eq!(body, b"hello");

        let received = received.await.unwrap().to_ascii_lowercase();
        assert!(received.starts_with("put /api/files/abc http/1.1"));
        assert!(received.contains("if-match: \"v1\""));
        assert!(received.contains("authorization: bearer token"));
        assert!(received.ends_with("cipher"));
    }

    #[tokio::test]
    async fn a_conflict_is_a_response_not_an_error() {
        let (address, _received) = serve_once("HTTP/1.1 412 Precondition Failed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
        let framed = send(&client(HTTP_OK).unwrap(), HTTP_OK, request("DELETE", format!("{address}/api/files/abc")), vec![]).await.unwrap();
        let (head, body) = unframe(&framed);
        assert_eq!(head["status"], 412);
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn an_unreachable_server_is_an_error() {
        // a port that was just free: nothing listens on it
        let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
        let result = send(&client(HTTP_OK).unwrap(), HTTP_OK, request("GET", format!("http://127.0.0.1:{port}/api/auth")), vec![]).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn refuses_what_the_policy_forbids() {
        let https_only = Policy { allow_http: false, accept_any_certificate: false };
        let client = client(HTTP_OK).unwrap();
        for (policy, url) in [
            (https_only, "http://example.org/api/auth"),
            (HTTP_OK, "file:///api/auth"),
            (HTTP_OK, "http://example.org/other"),
            (HTTP_OK, "not an address"),
        ] {
            assert!(send(&client, policy, request("GET", url.into()), vec![]).await.is_err(), "{url} was accepted");
        }
    }

    /// An HTTPS server with a certificate that no authority signed. It answers every connection.
    #[allow(deprecated)] // the provider reqwest uses here, and the only one these tests build
    async fn serve_self_signed() -> String {
        use std::sync::Arc;
        use tokio_rustls::rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
        use tokio_rustls::rustls::{crypto::ring::default_provider, ServerConfig};

        let certified = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()]).unwrap();
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(certified.key_pair.serialize_der()));
        let config = ServerConfig::builder_with_provider(Arc::new(default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![certified.cert.der().clone()], key)
            .unwrap();
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("https://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let (socket, _) = listener.accept().await.unwrap();
                // a client that refuses the certificate ends the handshake: not an error here
                let Ok(mut socket) = acceptor.accept(socket).await else { continue };
                let mut buffer = [0u8; 4096];
                let _ = socket.read(&mut buffer).await;
                let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok").await;
                let _ = socket.shutdown().await;
            }
        });
        address
    }

    #[tokio::test]
    async fn a_self_signed_certificate_is_refused_unless_the_policy_waives_the_check() {
        let address = serve_self_signed().await;
        let get = || request("GET", format!("{address}/api/auth"));

        let strict = Policy { allow_http: true, accept_any_certificate: false };
        assert!(send(&client(strict).unwrap(), strict, get(), vec![]).await.is_err());

        let lenient = Policy { allow_http: true, accept_any_certificate: true };
        let framed = send(&client(lenient).unwrap(), lenient, get(), vec![]).await.unwrap();
        let (head, body) = unframe(&framed);
        assert_eq!(head["status"], 200);
        assert_eq!(body, b"ok");
    }

    #[test]
    fn this_build_checks_certificates_outside_android() {
        assert_eq!(Policy::of_this_build().accept_any_certificate, cfg!(target_os = "android") && Policy::of_this_build().allow_http);
    }

    #[test]
    fn parses_a_percent_encoded_request() {
        let request = parse_request("%7B%22method%22%3A%22GET%22%2C%22url%22%3A%22https%3A%2F%2Fn.example%2Fapi%2Fauth%22%7D").unwrap();
        assert_eq!(request.method, "GET");
        assert_eq!(request.url, "https://n.example/api/auth");
        assert!(request.headers.is_empty());
    }
}
