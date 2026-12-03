use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};

use crate::secure_vault::{config_dir_file, read_encrypted_json_or_migrate, write_encrypted_json};

const DEFAULT_SUPABASE_AUTH_URL: &str = "https://xtvkltzmberxekoamala.supabase.co/auth/v1";
const DEFAULT_PAGES_PROXY_ORIGIN: &str = "https://supremeai-studio.pages.dev";
const DEFAULT_GATEWAY_ORIGIN: &str = "https://supremeai-api-ulw0.onrender.com";
const DEFAULT_CORE_ORIGIN: &str = "https://supremeai-primary-node-5xso.onrender.com";
const MAX_PROXY_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const USER_SESSION_FILE: &str = "user_session.json";
const SECURE_STORE_FILE: &str = "secure_store.json";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct UserSession {
    access_token: String,
    refresh_token: String,
    email: String,
    #[serde(default)]
    refresh_via_supabase: bool,
    #[serde(default)]
    previous_refresh_token: String,
    #[serde(default)]
    refresh_origin: String,
}

#[derive(Default)]
pub struct UserSessionState {
    session: Mutex<Option<UserSession>>,
    refreshing: std::sync::atomic::AtomicBool,
    refresh_reauth_required: std::sync::atomic::AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserLoginResult {
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    email: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyApiRequest {
    pub endpoint: String,
    pub method: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyApiResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
    pub body: String,
}

fn client_with_timeout(timeout_ms: u64) -> Result<reqwest::Client, String> {
    let clamped = timeout_ms.clamp(5_000, 60_000);
    reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_millis(clamped))
        .build()
        .map_err(|_| "Could not initialize the secure user connection.".to_string())
}

fn client() -> Result<reqwest::Client, String> {
    client_with_timeout(45_000)
}

fn push_unique_https_origin(origins: &mut Vec<String>, candidate: &str) {
    let clean = candidate.trim().trim_end_matches('/');
    if clean.starts_with("https://") && !origins.iter().any(|existing| existing == clean) {
        origins.push(clean.to_string());
    }
}

fn allowed_api_origins() -> Vec<String> {
    let mut origins = Vec::with_capacity(5);
    if let Ok(custom_api) = std::env::var("SUPREMEAI_API_URL") {
        push_unique_https_origin(&mut origins, &custom_api);
    }
    push_unique_https_origin(&mut origins, DEFAULT_PAGES_PROXY_ORIGIN);
    push_unique_https_origin(&mut origins, DEFAULT_GATEWAY_ORIGIN);
    if let Ok(custom_core) = std::env::var("SUPREMEAI_CORE_URL") {
        push_unique_https_origin(&mut origins, &custom_core);
    }
    push_unique_https_origin(&mut origins, DEFAULT_CORE_ORIGIN);
    origins
}

fn resolve_proxy_targets(endpoint: &str) -> Result<(String, Vec<String>), String> {
    let trimmed = endpoint.trim();
    if trimmed.is_empty()
        || trimmed.len() > 2048
        || trimmed.chars().any(char::is_control)
        || trimmed.contains("..")
    {
        return Err("Invalid API endpoint.".to_string());
    }

    let allowlist = allowed_api_origins();
    if trimmed.starts_with("https://") {
        for origin in &allowlist {
            let prefix = format!("{origin}/");
            if trimmed.starts_with(&prefix) {
                let path = &trimmed[origin.len()..];
                let mut ordered = vec![origin.clone()];
                for fallback in &allowlist {
                    if fallback != origin {
                        ordered.push(fallback.clone());
                    }
                }
                return Ok((path.to_string(), ordered));
            }
        }
        return Err("Blocked untrusted API origin in native bridge.".to_string());
    }

    if trimmed.starts_with("//")
        || !(trimmed.starts_with("/api/")
            || trimmed.starts_with("/v1/")
            || trimmed == "/health"
            || trimmed.starts_with("/health?"))
    {
        return Err("Blocked unsupported API path in native bridge.".to_string());
    }

    Ok((trimmed.to_string(), allowlist))
}

fn parse_http_method(raw: &str) -> Result<reqwest::Method, String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "GET" => Ok(reqwest::Method::GET),
        "POST" => Ok(reqwest::Method::POST),
        "PUT" => Ok(reqwest::Method::PUT),
        "PATCH" => Ok(reqwest::Method::PATCH),
        "DELETE" => Ok(reqwest::Method::DELETE),
        "HEAD" => Ok(reqwest::Method::HEAD),
        "OPTIONS" => Ok(reqwest::Method::OPTIONS),
        _ => Err("Unsupported HTTP method.".to_string()),
    }
}

fn should_failover_response(
    status: u16,
    headers: &HashMap<String, String>,
    body: &str,
    path: &str,
) -> bool {
    if matches!(status, 502..=504) {
        return true;
    }
    if status == 403 || status == 429 {
        let cf_challenge = headers.get("cf-mitigated").is_some_and(|v| v == "challenge")
            || headers
                .get("x-supremeai-edge-challenge")
                .is_some_and(|v| v == "1")
            || headers
                .get("content-type")
                .is_some_and(|ct| ct.to_ascii_lowercase().contains("text/html"))
            || body.contains("CF_EDGE_CHALLENGE")
            || body.contains("CAPTCHA_FAILED")
            || body.contains("challenge-platform");
        if cf_challenge {
            return true;
        }
    }
    status == 404 && (path.starts_with("/api/v1/auth/") || path.starts_with("/api/auth/"))
}

fn sync_native_session_from_auth_response(
    app: &AppHandle,
    state: &UserSessionState,
    path: &str,
    origin: &str,
    status: u16,
    body: &str,
) {
    let clean_path = path.split('?').next().unwrap_or(path).trim_end_matches('/');
    if matches!(clean_path, "/api/v1/auth/logout" | "/api/auth/logout") {
        let _ = clear_user_session(app, state);
        return;
    }

    if !(200..300).contains(&status) {
        return;
    }
    if !matches!(
        clean_path,
        "/api/v1/auth/login"
            | "/api/auth/login"
            | "/api/v1/auth/register"
            | "/api/auth/register"
            | "/api/v1/auth/refresh"
            | "/api/auth/refresh"
    ) {
        return;
    }

    let Ok(data) = serde_json::from_str::<Value>(body) else {
        return;
    };
    let _ = complete_login_from_payload(app, state, &data, "", false, origin);
}

#[tauri::command]
pub async fn proxy_api_request(
    app: AppHandle,
    request: ProxyApiRequest,
    state: State<'_, UserSessionState>,
) -> Result<ProxyApiResponse, String> {
    let method = parse_http_method(request.method.as_deref().unwrap_or("GET"))?;
    let (path_and_query, origins) = resolve_proxy_targets(&request.endpoint)?;
    // বাংলা মন্তব্য: WebView ও tray একই rotating session ব্যবহার করবে; পুরোনো refresh replay করে family revoke নয়।
    let clean_path = path_and_query.split('?').next().unwrap_or("").trim_end_matches('/');
    if method == reqwest::Method::POST && matches!(clean_path, "/api/v1/auth/refresh" | "/api/auth/refresh") {
        let snapshot = state.session.lock().ok().and_then(|session| session.clone());
        if let Some(snapshot) = snapshot {
            let proof = request.body.as_ref().and_then(|body| serde_json::from_str::<Value>(body).ok())
                .and_then(|data| data.get("refresh_token").and_then(Value::as_str).map(str::to_string)).unwrap_or_default();
            if proof == snapshot.refresh_token && !proof.is_empty() {
                if let Ok(mut current) = state.session.lock() {
                    if let Some(session) = current.as_mut().filter(|s| s.access_token == snapshot.access_token && s.refresh_token == proof) {
                        session.previous_refresh_token.clear();
                        persist_user_session(&app, session);
                    }
                }
            }
            let outcome = if refresh_proof_matches(&snapshot, &proof) { refresh_native_session(&app, &state, &snapshot.access_token).await }
                else { RefreshOutcome::ReauthRequired };
            let payload = if outcome == RefreshOutcome::Recovered {
                state.session.lock().ok().and_then(|session| session.as_ref().filter(|s| refresh_proof_matches(s, &proof))
                    .map(|s| json!({"access_token": s.access_token, "refresh_token": s.refresh_token})))
            } else { None };
            let status = if payload.is_some() { 200 } else if outcome == RefreshOutcome::RetryLater { 503 } else { 401 };
            return Ok(ProxyApiResponse { status, status_text: if status == 200 { "OK" } else { "Session refresh unavailable" }.into(),
                headers: HashMap::from([("content-type".into(), "application/json".into())]),
                body: payload.unwrap_or_else(|| json!({"error":"Session refresh unavailable"})).to_string() });
        }
    }
    let is_auth_route =
        path_and_query.starts_with("/api/v1/auth/") || path_and_query.starts_with("/api/auth/");
    let default_timeout = if is_auth_route { 45_000 } else { 25_000 };
    let http = client_with_timeout(request.timeout_ms.unwrap_or(default_timeout))?;

    let mut last_error = String::from("The SupremeAI API gateway could not be reached.");
    let mut last_response: Option<ProxyApiResponse> = None;

    for (idx, origin) in origins.iter().enumerate() {
        let target_url = format!("{origin}{path_and_query}");
        let mut builder = http
            .request(method.clone(), &target_url)
            .header(reqwest::header::USER_AGENT, "SupremeAI-Tauri-Client/2.5");
        if origin == DEFAULT_PAGES_PROXY_ORIGIN {
            builder = builder.header(reqwest::header::ORIGIN, "http://tauri.localhost");
        }

        for (raw_name, raw_val) in &request.headers {
            let lower = raw_name.trim().to_ascii_lowercase();
            if lower.is_empty()
                || matches!(
                    lower.as_str(),
                    "host" | "origin" | "referer" | "content-length" | "connection"
                )
            {
                continue;
            }
            builder = builder.header(raw_name.trim(), raw_val.as_str());
        }

        if let Some(body_payload) = &request.body {
            builder = builder.body(body_payload.clone());
        }

        match builder.send().await {
            Ok(resp) => {
                let status = resp.status().as_u16();
                let status_text = resp.status().canonical_reason().unwrap_or("").to_string();
                let mut headers_map = HashMap::new();
                for (h_name, h_val) in resp.headers().iter() {
                    if let Ok(val_str) = h_val.to_str() {
                        headers_map.insert(h_name.as_str().to_ascii_lowercase(), val_str.to_string());
                    }
                }
                let bytes = resp
                    .bytes()
                    .await
                    .map_err(|_| "Upstream service returned an unreadable response.".to_string())?;
                if bytes.len() > MAX_PROXY_RESPONSE_BYTES {
                    return Err("Upstream response exceeded native bridge size limit.".to_string());
                }
                let body_str = String::from_utf8_lossy(&bytes).to_string();
                let candidate_resp = ProxyApiResponse {
                    status,
                    status_text,
                    headers: headers_map,
                    body: body_str,
                };

                let has_more_origins = idx + 1 < origins.len();
                if has_more_origins
                    && should_failover_response(
                        candidate_resp.status,
                        &candidate_resp.headers,
                        &candidate_resp.body,
                        &path_and_query,
                    )
                {
                    last_response = Some(candidate_resp);
                    continue;
                }

                sync_native_session_from_auth_response(
                    &app,
                    &state,
                    &path_and_query,
                    origin,
                    candidate_resp.status,
                    &candidate_resp.body,
                );
                return Ok(candidate_resp);
            }
            Err(err) => {
                last_error = if err.is_timeout() {
                    format!("Request timed out while contacting {origin}.")
                } else {
                    "The SupremeAI API gateway could not be reached.".to_string()
                };
            }
        }
    }

    if let Some(resp) = last_response {
        return Ok(resp);
    }
    Err(last_error)
}

fn supabase_auth_url() -> Result<String, String> {
    let raw = std::env::var("SUPREMEAI_SUPABASE_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            option_env!("SUPREMEAI_SUPABASE_URL")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .map(|base| {
            let clean = base.trim_end_matches('/');
            if clean.ends_with("/auth/v1") {
                clean.to_string()
            } else {
                format!("{clean}/auth/v1")
            }
        })
        .unwrap_or_else(|| DEFAULT_SUPABASE_AUTH_URL.to_string());
    if !raw.starts_with("https://") {
        return Err("Authentication service URL must use HTTPS.".to_string());
    }
    Ok(raw)
}

fn supabase_anon_key() -> Result<String, String> {
    if let Ok(value) = std::env::var("SUPREMEAI_SUPABASE_ANON_KEY") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if let Some(compiled) = option_env!("SUPREMEAI_SUPABASE_ANON_KEY") {
        let trimmed = compiled.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    Err(
        "User sign-in is not configured on this device (missing SUPREMEAI_SUPABASE_ANON_KEY)."
            .to_string(),
    )
}

// Persisted user session sealed via AES-256-GCM so restarts keep the user signed in
// without exposing plaintext tokens on disk.
// Kill switch: SUPREMEAI_DESKTOP_NO_PERSIST_SESSION=1 (shared with admin session).
fn persist_user_session(app: &AppHandle, session: &UserSession) {
    if std::env::var("SUPREMEAI_DESKTOP_NO_PERSIST_SESSION").is_ok() {
        return;
    }
    let _ = write_encrypted_json(app, USER_SESSION_FILE, session);
}

fn clear_user_session(app: &AppHandle, state: &UserSessionState) -> Result<(), String> {
    let mut current = state.session.lock().map_err(|_| "The user session could not be cleared.".to_string())?;
    *current = None;
    // বাংলা মন্তব্য: refresh/new login-এর disk write-এর সঙ্গে একই lock; stale logout নতুন session মুছবে না।
    let _ = config_dir_file(app, USER_SESSION_FILE).map(std::fs::remove_file);
    Ok(())
}

fn seed_user_session(state: &UserSessionState, session: UserSession) {
    if let Ok(mut current) = state.session.lock() {
        *current = Some(session);
        state.refresh_reauth_required.store(false, std::sync::atomic::Ordering::Release);
    }
}

/// Access token for native-side calls that must be authenticated.
///
/// Only Rust reads this: the token is never serialised to the WebView, which is
/// why the feedback command (src-tauri/src/feedback.rs) submits from here.
pub fn current_access_token(state: &UserSessionState) -> Option<String> {
    state
        .session
        .lock()
        .ok()
        .and_then(|current| current.as_ref().map(|session| session.access_token.clone()))
}

pub fn load_persisted_user_session(app: &AppHandle, state: &UserSessionState) {
    if let Some(session) = read_encrypted_json_or_migrate::<UserSession>(app, USER_SESSION_FILE) {
        seed_user_session(state, session);
    }
}

fn complete_login_from_payload(
    app: &AppHandle,
    state: &UserSessionState,
    data: &Value,
    fallback_email: &str,
    refresh_via_supabase: bool,
    refresh_origin: &str,
) -> Option<UserLoginResult> {
    let access_token = data
        .get("access_token")
        .and_then(Value::as_str)
        .or_else(|| data.get("token").and_then(Value::as_str))
        .map(str::trim)
        .filter(|t| !t.is_empty())?;
    let refresh_token = data
        .get("refresh_token")
        .and_then(Value::as_str)
        .or_else(|| data.get("refreshToken").and_then(Value::as_str))
        .unwrap_or_default()
        .to_string();
    let session_email = data
        .pointer("/user/email")
        .and_then(Value::as_str)
        .or_else(|| data.get("email").and_then(Value::as_str))
        .unwrap_or(fallback_email)
        .to_string();
    let session = UserSession {
        access_token: access_token.to_string(),
        refresh_token,
        email: session_email.clone(),
        refresh_via_supabase,
        previous_refresh_token: String::new(),
        refresh_origin: refresh_origin.to_string(),
    };
    if let Ok(mut current) = state.session.lock() {
        *current = Some(session.clone());
        state.refresh_reauth_required.store(false, std::sync::atomic::Ordering::Release);
        // বাংলা মন্তব্য: login persist-ও refresh/logout-এর একই lock-এর ভেতরে; disk পুরোনো token-এ ফিরবে না।
        persist_user_session(app, &session);
    } else { return None; }
    Some(UserLoginResult {
        status: "authenticated".to_string(),
        email: Some(session_email),
    })
}

#[tauri::command]
pub async fn user_login(
    app: AppHandle,
    email: String,
    password: String,
    state: State<'_, UserSessionState>,
) -> Result<UserLoginResult, String> {
    let email = email.trim().to_lowercase();
    if email.is_empty()
        || email.len() > 254
        || email.chars().any(char::is_control)
        || password.is_empty()
        || password.len() > 1024
    {
        return Err("Enter a valid email and password.".to_string());
    }

    let http = client()?;

    // বাংলা মন্তব্য: Web-এর সাথে ১০০% অভিন্ন অথেনটিকেশন নিশ্চিত করতে প্রথমে ক্যানোনিকাল গেটওয়ে `/api/v1/auth/login` চেক করা হয়
    for origin in allowed_api_origins() {
        let mut req_builder = http
            .post(format!("{origin}/api/v1/auth/login"))
            .header(reqwest::header::USER_AGENT, "SupremeAI-Tauri-Client/2.5");
        if origin == DEFAULT_PAGES_PROXY_ORIGIN {
            req_builder = req_builder.header(reqwest::header::ORIGIN, "http://tauri.localhost");
        }
        let gateway_res = req_builder
            .json(&json!({ "username": email, "email": email, "password": password }))
            .send()
            .await;

        if let Ok(resp) = gateway_res {
            let status = resp.status();
            if status.is_success() {
                if let Ok(bytes) = resp.bytes().await {
                    if let Ok(data) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(done) =
                            complete_login_from_payload(&app, &state, &data, &email, false, &origin)
                        {
                            return Ok(done);
                        }
                    }
                }
            } else if status.as_u16() == 401 {
                return Err("Invalid email or password.".to_string());
            }
        }
    }

    let auth_url = supabase_auth_url()?;
    let key = supabase_anon_key()?;
    let response = http
        .post(format!("{auth_url}/token?grant_type=password"))
        .header("apikey", &key)
        .json(&json!({ "email": email, "password": password }))
        .send()
        .await
        .map_err(|_| "The SupremeAI authentication service could not be reached.".to_string())?;
    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "The authentication service returned an unreadable response.".to_string())?;
    if !status.is_success() {
        return Err(match status.as_u16() {
            400 | 401 => "Invalid email or password.".to_string(),
            403 => "This account is not authorized for desktop sign-in.".to_string(),
            422 => "The sign-in request was incomplete. Check your details.".to_string(),
            429 => "Too many sign-in attempts. Wait a moment and try again.".to_string(),
            _ => "The authentication service returned an error. Please try again.".to_string(),
        });
    }
    let data: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "The authentication service returned an unreadable response.".to_string())?;
    complete_login_from_payload(&app, &state, &data, &email, true, "")
        .ok_or_else(|| "The authentication service returned an invalid session.".to_string())
}

#[tauri::command]
pub async fn user_logout(app: AppHandle, state: State<'_, UserSessionState>) -> Result<(), String> {
    clear_user_session(&app, &state)
}

#[tauri::command]
pub async fn user_session(state: State<'_, UserSessionState>) -> Result<Option<String>, String> {
    Ok(state
        .session
        .lock()
        .map_err(|_| "The user session could not be read.".to_string())?
        .as_ref()
        .map(|session| session.email.clone()))
}

pub fn active_bearer_token(app: &AppHandle, state: &UserSessionState) -> Option<String> {
    if let Ok(guard) = state.session.lock() {
        if let Some(sess) = guard.as_ref() {
            let tok = sess.access_token.trim();
            if !tok.is_empty() {
                return Some(tok.to_string());
            }
        }
    }
    read_keystore(app)
        .get("supremeai_auth_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|tok| !tok.is_empty() && !tok.starts_with("tok_guest_"))
        .map(str::to_string)
}

// ---------------------------------------------------------------------------
// Encrypted AES-256-GCM keystore in the OS app-config directory.
// ---------------------------------------------------------------------------
fn read_keystore(app: &AppHandle) -> serde_json::Map<String, Value> {
    read_encrypted_json_or_migrate::<Value>(app, SECURE_STORE_FILE)
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

fn write_keystore(app: &AppHandle, store: serde_json::Map<String, Value>) -> Result<(), String> {
    write_encrypted_json(app, SECURE_STORE_FILE, &Value::Object(store))
}

#[tauri::command]
pub fn secure_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    if key.is_empty() || key.len() > 256 {
        return Err("Invalid secure store key.".to_string());
    }
    Ok(read_keystore(&app).get(&key).and_then(Value::as_str).map(str::to_string))
}

#[tauri::command]
pub fn secure_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if key.is_empty() || key.len() > 256 {
        return Err("Invalid secure store key.".to_string());
    }
    if value.len() > 65_536 {
        return Err("Value is too large for the secure store.".to_string());
    }
    let mut store = read_keystore(&app);
    store.insert(key, Value::String(value));
    write_keystore(&app, store)
}

#[tauri::command]
pub fn secure_remove(app: AppHandle, key: String) -> Result<(), String> {
    if key.is_empty() || key.len() > 256 {
        return Err("Invalid secure store key.".to_string());
    }
    let mut store = read_keystore(&app);
    store.remove(&key);
    write_keystore(&app, store)
}

#[derive(Debug, PartialEq)]
pub(crate) enum RefreshOutcome { Recovered, ReauthRequired, RetryLater }

struct RefreshGuard<'a>(&'a std::sync::atomic::AtomicBool);
impl Drop for RefreshGuard<'_> {
    fn drop(&mut self) { self.0.store(false, std::sync::atomic::Ordering::Release); }
}

fn refresh_proof_matches(session: &UserSession, proof: &str) -> bool {
    !proof.is_empty() && (proof == session.refresh_token || proof == session.previous_refresh_token)
}

fn refreshed_session(data: &Value, previous: &UserSession) -> Option<UserSession> {
    let access = data.get("access_token").or_else(|| data.get("token"))?.as_str()?.trim();
    if access.is_empty() || access == previous.access_token || access.starts_with("tok_guest_") { return None; }
    Some(UserSession {
        access_token: access.to_string(),
        refresh_token: data.get("refresh_token").or_else(|| data.get("refreshToken"))
            .and_then(Value::as_str).filter(|s| !s.trim().is_empty())
            .unwrap_or(&previous.refresh_token).to_string(),
        email: previous.email.clone(),
        refresh_via_supabase: previous.refresh_via_supabase,
        refresh_origin: previous.refresh_origin.clone(),
        // বাংলা মন্তব্য: UI বন্ধ থাকলে একাধিক rotation-এ তার শেষ জানা proof হারাব না; নতুন proof দেখালে anchor সরবে।
        previous_refresh_token: if previous.previous_refresh_token.is_empty() { previous.refresh_token.clone() } else { previous.previous_refresh_token.clone() },
    })
}

fn replace_if_current(current: &mut Option<UserSession>, previous: &UserSession, replacement: UserSession) -> bool {
    // বাংলা মন্তব্য: logout/new login/frontend rotation-এর পরে পুরোনো refresh response session ফেরাতে পারবে না।
    if current.as_ref().is_some_and(|session| session.access_token == previous.access_token
        && session.refresh_token == previous.refresh_token) {
        *current = Some(replacement);
        true
    } else { false }
}

fn require_reauth_for_current(state: &UserSessionState, previous: &UserSession) -> RefreshOutcome {
    // বাংলা মন্তব্য: ambiguous rotation replay নয়; stale response নতুন login-কে block করবে না।
    if let Ok(current) = state.session.lock() {
        if current.as_ref().is_some_and(|s| s.access_token == previous.access_token && s.refresh_token == previous.refresh_token) {
            state.refresh_reauth_required.store(true, std::sync::atomic::Ordering::Release);
            return RefreshOutcome::ReauthRequired;
        }
        return RefreshOutcome::Recovered;
    }
    RefreshOutcome::RetryLater
}

pub(crate) async fn refresh_native_session(app: &AppHandle, state: &UserSessionState, failed_token: &str) -> RefreshOutcome {
    use std::sync::atomic::Ordering;
    if state.refresh_reauth_required.load(Ordering::Acquire) { return RefreshOutcome::ReauthRequired; }
    if state.refreshing.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() {
        return RefreshOutcome::RetryLater;
    }
    let _guard = RefreshGuard(&state.refreshing);
    let previous = match state.session.lock().ok().and_then(|session| session.clone()) {
        Some(session) if session.access_token != failed_token => return RefreshOutcome::Recovered,
        Some(session) if !session.refresh_token.is_empty() => session,
        _ => return RefreshOutcome::ReauthRequired,
    };
    let reauth = || require_reauth_for_current(state, &previous);
    let Ok(client) = reqwest::Client::builder().https_only(true)
        .redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(10)).build() else {
        return RefreshOutcome::RetryLater;
    };
    let targets = if previous.refresh_via_supabase {
        let (Ok(url), Ok(key)) = (supabase_auth_url(), supabase_anon_key()) else { return reauth() };
        vec![(format!("{url}/token?grant_type=refresh_token"), Some(key))]
    } else {
        let origins = allowed_api_origins();
        let origin = if previous.refresh_origin.is_empty() { origins.first().cloned() }
            else { origins.into_iter().find(|origin| origin == &previous.refresh_origin) };
        let Some(origin) = origin else { return reauth() };
        vec![(format!("{origin}/api/v1/auth/refresh"), None)]
    };
    for (url, key) in targets {
        let mut request = client.post(&url).json(&json!({"refresh_token": previous.refresh_token}));
        if let Some(key) = key { request = request.header("apikey", key); }
        if url.starts_with(DEFAULT_PAGES_PROXY_ORIGIN) { request = request.header("Origin", "http://tauri.localhost"); }
        // বাংলা মন্তব্য: rotating refresh POST ambiguous হলে অন্য origin-এ replay নয়—token family revoke হতে পারে।
        let response = match request.send().await {
            Ok(response) => response,
            Err(error) if error.is_connect() => return RefreshOutcome::RetryLater,
            Err(_) => return reauth(),
        };
        if response.status().as_u16() == 429 { return RefreshOutcome::RetryLater; }
        if matches!(response.status().as_u16(), 400 | 401 | 403) { return reauth(); }
        if !response.status().is_success() { return reauth(); }
        let Ok(bytes) = crate::bounded_response::read_capped_stream(response.bytes_stream(), 65_536).await else { return reauth() };
        let Ok(data) = serde_json::from_slice::<Value>(&bytes) else { return reauth() };
        let Some(next) = refreshed_session(&data, &previous) else { return reauth() };
        if let Ok(mut current) = state.session.lock() {
            if replace_if_current(&mut current, &previous, next.clone()) {
                // বাংলা মন্তব্য: session lock-এর ভেতরে persist; পরের logout disk state-ও সরাবে।
                persist_user_session(app, &next);
            }
        }
        return RefreshOutcome::Recovered;
    }
    RefreshOutcome::RetryLater
}

#[cfg(test)]
mod auth_recovery_tests {
    use super::*;
    fn session(access: &str) -> UserSession {
        UserSession { access_token: access.into(), refresh_token: "refresh-fixture".into(), email: "fixture@example.invalid".into(), refresh_via_supabase: true, previous_refresh_token: String::new(), refresh_origin: String::new() }
    }
    #[test]
    fn rotates_tokens_but_preserves_omitted_refresh_identity_and_provider() {
        let old = session("old");
        let next = refreshed_session(&json!({"access_token":"new"}), &old).unwrap();
        assert_eq!(next.refresh_token, old.refresh_token);
        assert_eq!(next.email, old.email);
        assert!(next.refresh_via_supabase);
        assert_eq!(refreshed_session(&json!({"access_token":"new", "refresh_token":"rotated"}), &old).unwrap().refresh_token, "rotated");
        assert!(refreshed_session(&json!({"access_token":""}), &old).is_none());
        assert!(refreshed_session(&json!({"access_token":"old"}), &old).is_none());
        assert!(refreshed_session(&json!({"access_token":"tok_guest_fixture"}), &old).is_none());
    }
    #[test]
    fn stale_refresh_never_resurrects_logout_or_overwrites_new_login() {
        let old = session("old");
        let mut logged_out = None;
        assert!(!replace_if_current(&mut logged_out, &old, session("refresh-result")));
        let mut signed_in = Some(session("new-login"));
        assert!(!replace_if_current(&mut signed_in, &old, session("refresh-result")));
        assert_eq!(signed_in.unwrap().access_token, "new-login");
        let mut same = Some(old.clone());
        assert!(replace_if_current(&mut same, &old, session("refresh-result")));
    }
    #[test]
    fn idle_webview_refresh_proof_survives_background_rotations_without_server_replay() {
        let old = session("old");
        let next = refreshed_session(&json!({"access_token":"new", "refresh_token":"rotated"}), &old).unwrap();
        assert!(refresh_proof_matches(&next, "refresh-fixture"));
        assert!(refresh_proof_matches(&next, "rotated"));
        assert!(!refresh_proof_matches(&next, ""));
        assert!(!refresh_proof_matches(&next, "different-account"));
        let second = refreshed_session(&json!({"access_token":"newer", "refresh_token":"rotated-again"}), &next).unwrap();
        assert!(refresh_proof_matches(&second, "refresh-fixture"));
        assert!(!refresh_proof_matches(&second, "rotated"));
        assert!(refresh_proof_matches(&second, "rotated-again"));
    }
    #[test]
    fn terminal_refresh_blocks_replay_but_never_blocks_a_new_login() {
        let state = UserSessionState::default();
        let old = session("old");
        seed_user_session(&state, old.clone());
        assert_eq!(require_reauth_for_current(&state, &old), RefreshOutcome::ReauthRequired);
        assert!(state.refresh_reauth_required.load(std::sync::atomic::Ordering::Acquire));
        seed_user_session(&state, session("new-login"));
        assert!(!state.refresh_reauth_required.load(std::sync::atomic::Ordering::Acquire));
        assert_eq!(require_reauth_for_current(&state, &old), RefreshOutcome::Recovered);
        assert!(!state.refresh_reauth_required.load(std::sync::atomic::Ordering::Acquire));
    }
    #[test]
    fn refresh_guard_releases_single_flight_lock() {
        let active = std::sync::atomic::AtomicBool::new(true);
        { let _guard = RefreshGuard(&active); }
        assert!(!active.load(std::sync::atomic::Ordering::Acquire));
    }
}
