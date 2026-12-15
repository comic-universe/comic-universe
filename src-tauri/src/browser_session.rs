//! Browser-session transport for plugins whose source site sits behind an
//! interactive anti-bot challenge (e.g. Cloudflare "Just a moment...").
//!
//! Such sites cannot be scraped from a plugin server: the challenge needs a
//! real browser, and the clearance cookie is bound to the visitor's IP and
//! browser. Instead, the app keeps a hidden webview window on the source
//! origin. When the origin answers with a challenge, the window is shown so
//! the user can pass it once; the cookies then live in the app's webview
//! store. Plugin operations run inside that window as a plugin-provided
//! script, so requests are same-origin and carry the real session.
//!
//! The remote page gets **no** IPC access: the window matches no capability,
//! and results are read back by polling with `eval_with_callback`.
//!
//! Script contract (all globals on the session page's `window`):
//! - `__comicUniverseSource`: one (async) function per operation, called with
//!   the operation's JSON payload.
//! - Throw an error with `cloudflareChallenge = true` to make the app reload
//!   the origin, re-verify and retry.
//! - Return `{ __comicUniverseNavigate: url, operation, payload }` to continue
//!   on another page of the same origin (e.g. pages that refuse to run in an
//!   iframe); the window navigates there and runs `operation` on arrival.
//! - Set `__comicUniverseNeedsUser` while a person must interact with (or just
//!   see) the page; the window is shown until it is cleared.
//! - Push lines to `__comicUniverseLog` to report progress. They are printed
//!   to stderr and keep long operations from hitting the idle timeout.

use serde::Deserialize;
use serde_json::Value;

/// Session diagnostics go to stderr (the `tauri dev` terminal).
macro_rules! session_log {
    ($($arg:tt)*) => {
        eprintln!($($arg)*)
    };
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSessionCall {
    /// Stable identifier of the session (usually the plugin tag).
    pub key: String,
    /// Human readable name shown in the verification window title.
    pub title: Option<String>,
    /// Origin the session window stays on, e.g. `https://example.org`.
    pub origin: String,
    /// Plugin-provided script that defines `globalThis.__comicUniverseSource`.
    pub script: String,
    /// Operation to run (`search`, `getDetails`, `getChapters`, `getPages`, ...).
    pub operation: String,
    /// JSON body handed to the operation.
    #[serde(default)]
    pub payload: Value,
}

#[cfg(desktop)]
mod desktop {
    use std::{
        collections::{hash_map::DefaultHasher, HashMap},
        hash::{Hash, Hasher},
        sync::{
            atomic::{AtomicU64, Ordering},
            Arc, Mutex,
        },
        time::{Duration, Instant},
    };

    use serde_json::{json, Value};
    use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tokio::sync::oneshot;

    use super::BrowserSessionCall;

    const EVAL_TIMEOUT: Duration = Duration::from_secs(10);
    const POLL_INTERVAL: Duration = Duration::from_millis(400);
    /// How long an automatic (non-interactive) challenge may run hidden
    /// before the window is shown to the user.
    const AUTO_CHALLENGE_GRACE: Duration = Duration::from_secs(4);
    /// How long the user has to complete a visible challenge.
    const VERIFICATION_TIMEOUT: Duration = Duration::from_secs(300);
    /// An operation fails after this long without reporting progress...
    const OPERATION_IDLE_TIMEOUT: Duration = Duration::from_secs(90);
    /// ...or after this long in total.
    const OPERATION_MAX_DURATION: Duration = Duration::from_secs(15 * 60);

    #[derive(Default)]
    pub struct BrowserSessionState {
        ready_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
        next_id: AtomicU64,
    }

    impl BrowserSessionState {
        fn ready_lock(&self, label: &str) -> Arc<tokio::sync::Mutex<()>> {
            let mut locks = self.ready_locks.lock().unwrap_or_else(|e| e.into_inner());
            locks
                .entry(label.to_string())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        }
    }

    enum OperationOutcome {
        Done(Value),
        /// Page navigated away or the script reported a challenge: re-verify.
        Retry(String),
    }

    fn window_label(key: &str) -> String {
        let cleaned: String = key
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
            .take(60)
            .collect();
        format!("browser-session-{}", if cleaned.is_empty() { "default" } else { &cleaned })
    }

    fn parse_origin(raw: &str) -> Result<Url, String> {
        let url = Url::parse(raw.trim()).map_err(|e| format!("Invalid session origin: {e}"))?;
        if url.scheme() != "https" || url.host_str().is_none() {
            return Err("Browser session origin must be an https URL".into());
        }
        let mut origin = url.clone();
        origin.set_path("/");
        origin.set_query(None);
        origin.set_fragment(None);
        Ok(origin)
    }

    fn is_valid_operation(op: &str) -> bool {
        !op.is_empty() && op.len() <= 64 && op.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    }

    fn script_version(script: &str) -> String {
        let mut hasher = DefaultHasher::new();
        script.hash(&mut hasher);
        format!("{:x}", hasher.finish())
    }

    /// Evaluates an expression that returns a JSON string and parses it.
    async fn eval_json<R: Runtime>(window: &WebviewWindow<R>, js: &str) -> Result<Value, String> {
        let (tx, rx) = oneshot::channel::<String>();
        let tx = Mutex::new(Some(tx));
        window
            .eval_with_callback(js, move |raw| {
                if let Some(tx) = tx.lock().ok().and_then(|mut guard| guard.take()) {
                    let _ = tx.send(raw);
                }
            })
            .map_err(|e| format!("Failed to evaluate script in session window: {e}"))?;

        let raw = tokio::time::timeout(EVAL_TIMEOUT, rx)
            .await
            .map_err(|_| "Session window did not respond".to_string())?
            .map_err(|_| "Session window closed".to_string())?;

        // The callback receives the JSON-serialised result. Our expressions
        // return JSON strings, so unwrap one level when needed.
        let first: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        Ok(match first {
            Value::String(inner) => serde_json::from_str(&inner).unwrap_or(Value::String(inner)),
            other => other,
        })
    }

    const STATUS_PROBE: &str = r#"(function(){try{
var t=document.title||'';
var byTitle=/just a moment|um momento|un momento|attention required|verify you are human|checking your browser/i.test(t);
var byElement=!!document.querySelector('#challenge-form,#challenge-stage,#challenge-running,#challenge-error-text');
return JSON.stringify({href:location.href,readyState:document.readyState,challenged:byTitle||byElement,byTitle:byTitle,byElement:byElement,title:t.slice(0,80)});
}catch(e){return JSON.stringify({error:String(e)})}})()"#;

    fn get_or_create_window<R: Runtime>(
        app: &AppHandle<R>,
        label: &str,
        title: &str,
        origin: &Url,
    ) -> Result<(WebviewWindow<R>, bool), String> {
        if let Some(window) = app.get_webview_window(label) {
            return Ok((window, false));
        }

        let allowed_host = origin.host_str().unwrap_or_default().to_string();
        let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(origin.clone()))
            .title(format!("{title} — verificação"))
            .inner_size(480.0, 720.0)
            .visible(false)
            .focused(false)
            .on_navigation(move |url| {
                // Keep the session window on web content only; challenge
                // pages may hop through other https hosts.
                let ok = matches!(url.scheme(), "https" | "about" | "blob");
                if !ok {
                    session_log!("[browser-session] blocked navigation to {url} (session host {allowed_host})");
                }
                ok
            })
            .build()
            .map_err(|e| format!("Failed to open session window: {e}"))?;
        Ok((window, true))
    }

    /// Makes sure the session window exists, sits on the origin and is past
    /// any challenge. Shows the window while user interaction is needed.
    async fn ensure_ready<R: Runtime>(
        app: &AppHandle<R>,
        state: &BrowserSessionState,
        label: &str,
        title: &str,
        origin: &Url,
        navigate_to: Option<&Url>,
    ) -> Result<WebviewWindow<R>, String> {
        let lock = state.ready_lock(label);
        let _guard = lock.lock().await;

        let (window, _created) = get_or_create_window(app, label, title, origin)?;
        let target_path = navigate_to.map(|url| url.path().trim_end_matches('/').to_string());
        if let Some(url) = navigate_to {
            session_log!("[browser-session:{label}] navigate {url}");
            let _ = window.navigate(url.clone());
            tokio::time::sleep(Duration::from_millis(800)).await;
        }

        let host = origin.host_str().unwrap_or_default().to_string();
        let started = Instant::now();
        let mut shown = false;
        let mut challenge_since: Option<Instant> = None;
        let mut last_status: Option<String> = None;

        loop {
            let Some(window) = app.get_webview_window(label) else {
                return Err("A janela de verificação foi fechada antes de concluir.".into());
            };

            let status = eval_json(&window, STATUS_PROBE).await.unwrap_or(Value::Null);
            let href = status.get("href").and_then(Value::as_str).unwrap_or_default();
            let parsed_href = Url::parse(href).ok();
            let on_origin = parsed_href
                .as_ref()
                .and_then(|u| u.host_str().map(|h| h == host))
                .unwrap_or(false);
            // After a navigation, wait until the new page is the one loaded.
            let on_target = match (&target_path, &parsed_href) {
                (Some(path), Some(url)) => url.path().trim_end_matches('/') == path,
                (Some(_), None) => false,
                (None, _) => true,
            };
            let challenged = status.get("challenged").and_then(Value::as_bool).unwrap_or(false);
            let complete = status.get("readyState").and_then(Value::as_str) == Some("complete");
            let summary = format!("href={href} complete={complete} challenged={challenged} on_origin={on_origin} raw={status}");
            if last_status.as_deref() != Some(summary.as_str()) {
                session_log!("[browser-session:{label}] status {summary}");
                last_status = Some(summary);
            }

            if on_origin && on_target && complete && !challenged {
                session_log!("[browser-session:{label}] ready");
                if shown {
                    let _ = window.hide();
                }
                return Ok(window);
            }

            if challenged {
                let since = *challenge_since.get_or_insert_with(Instant::now);
                if !shown && since.elapsed() >= AUTO_CHALLENGE_GRACE {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                    shown = true;
                }
            } else {
                challenge_since = None;
                if !on_origin && complete && href.starts_with("about:") {
                    let _ = window.navigate(origin.clone());
                }
            }

            let limit = if shown { VERIFICATION_TIMEOUT } else { VERIFICATION_TIMEOUT + AUTO_CHALLENGE_GRACE };
            if started.elapsed() > limit {
                let _ = window.hide();
                return Err("A verificação do site não foi concluída a tempo.".into());
            }

            tokio::time::sleep(POLL_INTERVAL).await;
        }
    }

    async fn run_operation<R: Runtime>(
        window: &WebviewWindow<R>,
        state: &BrowserSessionState,
        script: &str,
        operation: &str,
        payload: &Value,
        version: &str,
    ) -> Result<OperationOutcome, String> {
        let id = state.next_id.fetch_add(1, Ordering::Relaxed);
        let op = serde_json::to_string(operation).map_err(|e| e.to_string())?;
        let payload = serde_json::to_string(payload).map_err(|e| e.to_string())?;
        let version_js = serde_json::to_string(version).map_err(|e| e.to_string())?;

        let start_js = format!(
            r#"(function(){{try{{
var src=window.__comicUniverseSource;
if(!src||window.__comicUniverseSourceVersion!=={version_js}) return JSON.stringify({{needsScript:true}});
var fn=src[{op}];
if(typeof fn!=='function') return JSON.stringify({{error:'Operation not supported by plugin script: '+{op}}});
var R=window.__comicUniverseResults||(window.__comicUniverseResults={{}});
R[{id}]={{pending:true}};
Promise.resolve().then(function(){{return fn({payload});}}).then(
 function(v){{R[{id}]={{ok:true,value:v===undefined?null:v}};}},
 function(e){{R[{id}]={{ok:false,error:String((e&&e.message)||e),challenge:!!(e&&e.cloudflareChallenge)}};}});
return JSON.stringify({{started:true}});
}}catch(e){{return JSON.stringify({{error:String((e&&e.message)||e)}})}}}})()"#
        );

        let mut started = eval_json(window, &start_js).await?;
        if started.get("needsScript").and_then(Value::as_bool) == Some(true) {
            let install = format!(
                "(function(){{try{{\n{}\n;window.__comicUniverseSourceVersion={version_js};return JSON.stringify({{ok:true}});}}catch(e){{return JSON.stringify({{error:String((e&&e.message)||e)}})}}}})()",
                script
            );
            let installed = eval_json(window, &install).await?;
            if let Some(error) = installed.get("error").and_then(Value::as_str) {
                return Err(format!("Plugin script failed to load: {error}"));
            }
            started = eval_json(window, &start_js).await?;
        }

        if let Some(error) = started.get("error").and_then(Value::as_str) {
            return Err(error.to_string());
        }
        if started.get("started").and_then(Value::as_bool) != Some(true) {
            return Ok(OperationOutcome::Retry("operation did not start".into()));
        }

        // `__comicUniverseLog` is a queue of progress lines written by the script.
        let poll_js = format!(
            r#"(function(){{var L=(window.__comicUniverseLog||[]).splice(0);var R=window.__comicUniverseResults||{{}};var r=R[{id}];
if(!r) return JSON.stringify({{lost:true,log:L}});
if(r.pending) return JSON.stringify({{pending:true,needsUser:!!window.__comicUniverseNeedsUser,log:L}});
delete R[{id}];var o=Object.assign({{}},r);o.log=L;return JSON.stringify(o);}})()"#
        );

        let started_at = Instant::now();
        let mut deadline = started_at + OPERATION_IDLE_TIMEOUT;
        let mut shown_for_user = false;
        let mut last_progress = String::new();
        loop {
            tokio::time::sleep(POLL_INTERVAL).await;
            let result = match eval_json(window, &poll_js).await {
                Ok(value) => value,
                // Page may be mid-navigation; keep polling until the deadline.
                Err(_) if Instant::now() < deadline => continue,
                Err(e) => return Err(e),
            };

            // The script raises `__comicUniverseNeedsUser` while the site
            // shows something only a person can handle (e.g. its own captcha).
            let needs_user = result.get("needsUser").and_then(Value::as_bool) == Some(true);
            if needs_user && !shown_for_user {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                shown_for_user = true;
            } else if !needs_user && shown_for_user && result.get("pending").is_some() {
                let _ = window.hide();
                shown_for_user = false;
            }
            if needs_user {
                deadline = deadline.max(Instant::now() + POLL_INTERVAL * 4);
            }
            if let Some(lines) = result.get("log").and_then(Value::as_array) {
                for line in lines.iter().filter_map(Value::as_str) {
                    session_log!("[browser-session:{}] {line}", window.label());
                    last_progress = line.to_string();
                }
                if !lines.is_empty() {
                    deadline = (Instant::now() + OPERATION_IDLE_TIMEOUT).min(started_at + OPERATION_MAX_DURATION);
                }
            }
            if !result.get("pending").and_then(Value::as_bool).unwrap_or(false) && shown_for_user {
                let _ = window.hide();
                shown_for_user = false;
            }

            if result.get("pending").and_then(Value::as_bool) == Some(true) {
                if Instant::now() > deadline {
                    let error = format!(
                        "Plugin operation '{}' timed out (last progress: {})",
                        operation,
                        if last_progress.is_empty() { "none" } else { &last_progress }
                    );
                    session_log!("[browser-session:{}] {error}", window.label());
                    return Err(error);
                }
                continue;
            }
            if result.get("lost").and_then(Value::as_bool) == Some(true) {
                return Ok(OperationOutcome::Retry("session page navigated".into()));
            }
            if result.get("ok").and_then(Value::as_bool) == Some(true) {
                return Ok(OperationOutcome::Done(result.get("value").cloned().unwrap_or(Value::Null)));
            }
            if result.get("challenge").and_then(Value::as_bool) == Some(true) {
                return Ok(OperationOutcome::Retry("challenge".into()));
            }
            let error = result
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Unknown plugin script error");
            session_log!("[browser-session:{}] {} failed: {error}", window.label(), operation);
            return Err(error.to_string());
        }
    }

    pub async fn call<R: Runtime>(
        app: AppHandle<R>,
        state: &BrowserSessionState,
        request: BrowserSessionCall,
    ) -> Result<Value, String> {
        if !is_valid_operation(&request.operation) {
            return Err("Invalid operation name".into());
        }
        if request.script.trim().is_empty() {
            return Err("Plugin did not provide a session script".into());
        }

        let origin = parse_origin(&request.origin)?;
        let label = window_label(&request.key);
        let title = request
            .title
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| origin.host_str().unwrap_or("Site").to_string());
        let version = script_version(&request.script);

        let mut operation = request.operation.clone();
        let mut payload = request.payload.clone();
        let mut navigate_to: Option<Url> = None;
        let mut last_reason = String::new();
        let mut retries = 0;
        let mut hops = 0;
        session_log!("[browser-session:{label}] call {operation}");

        while retries < 3 {
            let target = navigate_to.clone().or_else(|| (last_reason == "challenge").then(|| origin.clone()));
            let window = ensure_ready(&app, state, &label, &title, &origin, target.as_ref()).await?;
            match run_operation(&window, state, &request.script, &operation, &payload, &version).await? {
                OperationOutcome::Done(value) => {
                    // A script may ask to continue on another page of the same
                    // site, e.g. readers that refuse to run inside iframes:
                    // { __comicUniverseNavigate: url, operation, payload }
                    if let Some(next) = value.get("__comicUniverseNavigate").and_then(Value::as_str) {
                        let next_url = Url::parse(next).map_err(|e| format!("Invalid navigation URL: {e}"))?;
                        let next_op = value.get("operation").and_then(Value::as_str).unwrap_or_default().to_string();
                        if next_url.scheme() != "https" || next_url.host_str() != origin.host_str() {
                            return Err("Plugin script asked to navigate off the session origin".into());
                        }
                        if !is_valid_operation(&next_op) {
                            return Err("Plugin script asked for an invalid follow-up operation".into());
                        }
                        hops += 1;
                        if hops > 3 {
                            return Err("Plugin script navigated too many times".into());
                        }
                        session_log!("[browser-session:{label}] {operation} continues as {next_op} on {next_url}");
                        operation = next_op;
                        payload = value.get("payload").cloned().unwrap_or(Value::Null);
                        navigate_to = Some(next_url);
                        last_reason.clear();
                        continue;
                    }
                    session_log!("[browser-session:{label}] {operation} done");
                    return Ok(value);
                }
                OperationOutcome::Retry(reason) => {
                    session_log!("[browser-session:{label}] retry {operation} after: {reason}");
                    retries += 1;
                    last_reason = reason;
                }
            }
        }

        Err(json!({ "message": "Browser session operation failed after retries", "reason": last_reason }).to_string())
    }
}

#[cfg(desktop)]
pub use desktop::BrowserSessionState;

#[cfg(desktop)]
#[tauri::command]
pub async fn browser_session_call(
    app: tauri::AppHandle,
    state: tauri::State<'_, BrowserSessionState>,
    request: BrowserSessionCall,
) -> Result<Value, String> {
    desktop::call(app, &state, request).await
}

#[cfg(mobile)]
#[derive(Default)]
pub struct BrowserSessionState;

#[cfg(mobile)]
#[tauri::command]
pub async fn browser_session_call(request: BrowserSessionCall) -> Result<Value, String> {
    let _ = request;
    Err("Browser-session plugins are not supported on mobile yet".into())
}
