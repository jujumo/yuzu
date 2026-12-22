// The shell: a window showing the bundled webapp, and the commands it calls for
// what a webview cannot do itself. The logic is in the yuzu_native crate.

// No console window next to the application on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};
use yuzu_native::http;
use yuzu_native::store::Store;

struct Native {
    store: Store,
    client: http::Client,
    policy: http::Policy,
}

/// Bytes travel as the raw body of a call, and what describes them in a header.
fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    let value = request.headers().get(name).ok_or_else(|| format!("missing header {name}"))?;
    value.to_str().map_err(|error| error.to_string())
}

fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(data) => Ok(data.clone()),
        InvokeBody::Json(_) => Err("expected bytes".into()),
    }
}

/// The error the webview takes for "no such file".
const NOT_FOUND: &str = "not-found";

#[tauri::command]
fn store_read(name: String, native: State<'_, Native>) -> Result<Response, String> {
    match native.store.read(&name) {
        Ok(Some(data)) => Ok(Response::new(data)),
        Ok(None) => Err(NOT_FOUND.into()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn store_write(request: Request<'_>, native: State<'_, Native>) -> Result<(), String> {
    let name = header(&request, "x-yuzu-name")?;
    native.store.write(name, &body(&request)?).map_err(|error| error.to_string())
}

#[tauri::command]
fn store_remove(name: String, native: State<'_, Native>) -> Result<(), String> {
    native.store.remove(&name).map_err(|error| error.to_string())
}

#[tauri::command]
async fn http_request(request: Request<'_>, native: State<'_, Native>) -> Result<Response, String> {
    let described = http::parse_request(header(&request, "x-yuzu-request")?)?;
    let body = body(&request)?;
    http::send(&native.client, native.policy, described, body).await.map(Response::new)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // Local, not roaming: a cache, that each device fills from the server.
            let dir = app.path().app_local_data_dir()?.join("vault");
            app.manage(Native {
                store: Store::open(dir)?,
                client: http::client()?,
                policy: http::Policy::of_this_build(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![store_read, store_write, store_remove, http_request])
        .run(tauri::generate_context!())
        .expect("error while running yuzu");
}
