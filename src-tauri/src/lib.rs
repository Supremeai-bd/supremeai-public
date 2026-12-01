use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

mod admin;
mod auth;
mod feedback;
mod secure_vault;
mod speech;
mod tray_tunnel;
mod updater;

use admin::{admin_dashboard, admin_login, admin_logout, admin_verify_totp, AdminSessionState};
use auth::{
    proxy_api_request, secure_get, secure_remove, secure_set, user_login, user_logout,
    user_session, UserSessionState,
};
use feedback::submit_feedback;
use speech::synthesize_speech;
use tray_tunnel::{get_home_tunnel_status, set_home_tunnel_enabled, HomeTunnelState};
use updater::{
    apply_pending_update_on_startup, apply_staged_update, clear_pending_update,
    get_app_runtime_info, get_pending_update, stage_silent_update,
};

const DEFAULT_GATEWAY: &str = "https://supremeai-api-ulw0.onrender.com";
const MAX_PROMPT_BYTES: usize = 80_000;
const MAX_HISTORY_BYTES: usize = 160_000;
const MAX_REPLY_BYTES: usize = 1_000_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatRequest {
    prompt: String,
    model: String,
    conversation_id: String,
    #[serde(default)]
    history: Vec<ChatTurn>,
    #[serde(default)]
    system_instruction: Option<String>,
    #[serde(default)]
    temperature: Option<f64>,
    #[serde(default)]
    max_tokens: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatTurn {
    role: String,
    content: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatResult {
    text: String,
    conversation_id: Option<String>,
}

// বাংলা মন্তব্য: Web, Mobile এবং VS Code-এর সাথে অভিন্ন মডেল আইডি ম্যাপিং
fn model_id(selection: &str) -> &'static str {
    match selection.trim() {
        "supreme-core" | "balanced" => "supreme-core",
        "supreme-spark" | "fast" => "supreme-spark",
        "supreme-reason" | "pro" => "supreme-reason",
        "supreme-deep" | "deep" => "supreme-deep",
        "supremeai-web" | "supreme-web" => "supremeai-web",
        "supremeai-api" | "supreme-api" => "supremeai-api",
        "supremeai/openrouter" => "supremeai/openrouter",
        "supremeai/groq" => "supremeai/groq",
        _ => "auto",
    }
}

fn process_sse_line(
    line: &str,
    full_text: &mut String,
    conversation_id: &mut Option<String>,
) -> Option<String> {
    let data = line.strip_prefix("data:")?.trim();
    if data.is_empty() || data == "[DONE]" {
        return None;
    }

    let event: Value = serde_json::from_str(data).ok()?;
    if let Some(id) = event.get("conversation_id").and_then(Value::as_str) {
        *conversation_id = Some(id.to_string());
    }
    let token = event
        .pointer("/choices/0/delta/content")
        .and_then(Value::as_str)
        .or_else(|| event.get("token").and_then(Value::as_str))
        .or_else(|| event.get("delta").and_then(Value::as_str))?
        .to_string();
    full_text.push_str(&token);
    Some(token)
}

#[tauri::command]
async fn send_chat(
    request: ChatRequest,
    on_chunk: Channel<String>,
    user_state: tauri::State<'_, UserSessionState>,
) -> Result<ChatResult, String> {
    let prompt = request.prompt.trim();
    if prompt.is_empty() {
        return Err("Enter a message before sending.".to_string());
    }
    if prompt.len() > MAX_PROMPT_BYTES {
        return Err("The message is too long for this build.".to_string());
    }
    if request.conversation_id.is_empty()
        || request.conversation_id.len() > 128
        || !request
            .conversation_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
    {
        return Err("Invalid conversation identifier.".to_string());
    }

    let base = std::env::var("SUPREMEAI_API_URL").unwrap_or_else(|_| DEFAULT_GATEWAY.to_string());
    let base = base.trim().trim_end_matches('/');
    if !base.starts_with("https://") {
        return Err("The SupremeAI Gateway endpoint must use HTTPS.".to_string());
    }

    let system_prompt = request
        .system_instruction
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= MAX_PROMPT_BYTES)
        .unwrap_or("You are SupremeAI. Be useful, clear, and honest about limitations. Do not claim to have used tools or verified current information unless you actually have.");

    let mut messages = vec![json!({
        "role": "system",
        "content": system_prompt
    })];
    let history_start = request.history.len().saturating_sub(10);
    let mut history_bytes: usize = 0;
    for turn in request.history.iter().skip(history_start) {
        let turn_bytes = turn.content.len();
        if (turn.role == "user" || turn.role == "assistant")
            && turn_bytes <= MAX_PROMPT_BYTES
            && history_bytes.saturating_add(turn_bytes) <= MAX_HISTORY_BYTES
        {
            messages.push(json!({ "role": turn.role, "content": turn.content }));
            history_bytes += turn_bytes;
        }
    }
    messages.push(json!({ "role": "user", "content": prompt }));

    let mut payload = json!({
        "model": model_id(&request.model),
        "messages": messages,
        "stream": true,
        "conversation_id": request.conversation_id,
    });
    if let Some(temp) = request.temperature {
        payload["temperature"] = json!(temp.clamp(0.0, 2.0));
    }
    if let Some(max_tok) = request.max_tokens {
        payload["max_tokens"] = json!(max_tok.clamp(64, 65_536));
    }

    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "Could not initialize the secure Gateway connection.".to_string())?;
    let mut request_builder = client
        .post(format!("{base}/v1/chat/completions"))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&payload);
    if let Some(token) = auth::current_access_token(&user_state) {
        request_builder = request_builder.bearer_auth(token);
    } else {
        request_builder = request_builder.header("X-SupremeAI-Key", "guest");
    }
    let response = request_builder
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "The Gateway timed out. Please try again.".to_string()
            } else {
                "The SupremeAI Gateway could not be reached.".to_string()
            }
        })?;

    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 => "Your session has expired. Please sign in again.".to_string(),
            403 => "This account is not authorized to access this model.".to_string(),
            429 => "Rate limit reached. Please wait a moment and try again.".to_string(),
            502..=504 => "The SupremeAI Gateway is temporarily unavailable. Please try again.".to_string(),
            code => format!("The SupremeAI Gateway returned an error (HTTP {code}). Please try again."),
        });
    }

    let is_event_stream = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.contains("text/event-stream"));

    let mut full_text = String::new();
    let mut response_conversation_id = None;
    if is_event_stream {
        let mut stream = response.bytes_stream();
        let mut pending: Vec<u8> = Vec::new();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|_| "The Gateway stream was interrupted.".to_string())?;
            pending.extend_from_slice(&bytes);
            while let Some(newline) = pending.iter().position(|byte| *byte == b'\n') {
                let line = String::from_utf8_lossy(&pending[..newline]).to_string();
                pending.drain(..=newline);
                if let Some(token) =
                    process_sse_line(&line, &mut full_text, &mut response_conversation_id)
                {
                    let _ = on_chunk.send(token);
                }
                if full_text.len() > MAX_REPLY_BYTES {
                    return Err("The response exceeded the message limit.".to_string());
                }
            }
            if pending.len() > 65_536 {
                return Err("The Gateway sent an oversized stream event.".to_string());
            }
        }
        if !pending.is_empty() {
            let line = String::from_utf8_lossy(&pending).to_string();
            if let Some(token) =
                process_sse_line(&line, &mut full_text, &mut response_conversation_id)
            {
                let _ = on_chunk.send(token);
            }
        }
    } else {
        let body: Value = response
            .json()
            .await
            .map_err(|_| "The Gateway returned an unreadable response.".to_string())?;
        if let Some(id) = body.get("conversation_id").and_then(Value::as_str) {
            response_conversation_id = Some(id.to_string());
        }
        full_text = body
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .or_else(|| body.pointer("/choices/0/delta/content").and_then(Value::as_str))
            .or_else(|| body.get("answer").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string();
        if full_text.len() > MAX_REPLY_BYTES {
            return Err("The response exceeded the message limit.".to_string());
        }
        if !full_text.is_empty() {
            let _ = on_chunk.send(full_text.clone());
        }
    }

    if full_text.trim().is_empty() {
        return Err("The Gateway returned an empty response. Please try again.".to_string());
    }

    Ok(ChatResult {
        text: full_text,
        conversation_id: response_conversation_id.or(Some(request.conversation_id)),
    })
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalBrowserFetchResult {
    pub(crate) status: u16,
    pub(crate) final_url: String,
    pub(crate) content_type: String,
    pub(crate) body: String,
    pub(crate) captured_cookie_header: String,
}

fn is_private_or_local_url_host(parsed: &reqwest::Url) -> bool {
    let Some(raw_host) = parsed.host_str() else {
        return true;
    };
    let host = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return true;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_private()
                    || v4.is_loopback()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
            }
            std::net::IpAddr::V6(v6) => {
                v6.is_loopback()
                    || v6.is_unspecified()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    false
}

pub(crate) async fn execute_local_browser_fetch(
    url: String,
    method: Option<String>,
    cookie: Option<String>,
    content_type: Option<String>,
    body: Option<String>,
) -> Result<LocalBrowserFetchResult, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| "Invalid URL.".to_string())?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http and https URLs are supported.".to_string()),
    }
    if is_private_or_local_url_host(&parsed) {
        return Err("Private, loopback, and LAN addresses are blocked for security.".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 8 {
                attempt.stop()
            } else if is_private_or_local_url_host(attempt.url()) {
                attempt.error("Redirect to private or local network blocked.")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let req_method = match method
        .as_deref()
        .map(|m| m.trim().to_ascii_uppercase())
        .as_deref()
    {
        Some("POST") => reqwest::Method::POST,
        Some("PUT") => reqwest::Method::PUT,
        Some("PATCH") => reqwest::Method::PATCH,
        Some("DELETE") => reqwest::Method::DELETE,
        Some("HEAD") => reqwest::Method::HEAD,
        _ => reqwest::Method::GET,
    };

    let mut req_builder = client
        .request(req_method.clone(), parsed)
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        );

    if let Some(raw_cookie) = cookie {
        let trimmed_cookie = raw_cookie.trim();
        if !trimmed_cookie.is_empty() {
            req_builder = req_builder.header(reqwest::header::COOKIE, trimmed_cookie);
        }
    }

    if let Some(raw_ct) = content_type {
        let trimmed_ct = raw_ct.trim();
        if !trimmed_ct.is_empty() {
            req_builder = req_builder.header(reqwest::header::CONTENT_TYPE, trimmed_ct);
        }
    }

    if req_method != reqwest::Method::GET && req_method != reqwest::Method::HEAD {
        if let Some(payload) = body {
            req_builder = req_builder.body(payload);
        }
    }

    let response = req_builder
        .send()
        .await
        .map_err(|e| format!("Local browser fetch failed: {e}"))?;

    let status = response.status().as_u16();
    let final_url = response.url().to_string();
    let resp_content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/html; charset=utf-8")
        .to_string();

    let mut cookie_pairs: Vec<String> = Vec::new();
    for raw_set_cookie in response.headers().get_all(reqwest::header::SET_COOKIE).iter() {
        if let Ok(sc_str) = raw_set_cookie.to_str() {
            if let Some(pair) = sc_str.split(';').next() {
                let clean_pair = pair.trim();
                if clean_pair.contains('=') {
                    cookie_pairs.push(clean_pair.to_string());
                }
            }
        }
    }
    let captured_cookie_header = cookie_pairs.join("; ");

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read response body: {e}"))?;
    let capped = if bytes.len() > 2_000_000 { &bytes[..2_000_000] } else { &bytes[..] };
    let body_text = String::from_utf8_lossy(capped).to_string();

    Ok(LocalBrowserFetchResult {
        status,
        final_url,
        content_type: resp_content_type,
        body: body_text,
        captured_cookie_header,
    })
}

/// বাংলা মন্তব্য: লোকাল ডিভাইসের IP দিয়ে সরাসরি ওয়েব পেজ ফেচ করে (Cloudflare 429 প্রক্সি ব্লক এড়াতে এবং ভল্ট কুকি/ফর্ম সাবমিট সমর্থন করতে)
#[tauri::command]
async fn local_browser_fetch(
    url: String,
    method: Option<String>,
    cookie: Option<String>,
    content_type: Option<String>,
    body: Option<String>,
) -> Result<LocalBrowserFetchResult, String> {
    execute_local_browser_fetch(url, method, cookie, content_type, body).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn fit_main_window_to_monitor(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(Some(monitor)) = win.current_monitor() else {
        let _ = win.center();
        return;
    };
    let scale = monitor.scale_factor().max(1.0);
    let screen_w = (monitor.size().width as f64) / scale;
    let screen_h = (monitor.size().height as f64) / scale;
    // বাংলা মন্তব্য: উইন্ডোজ টাস্কবার ও ডিসপ্লে স্কেলিং (125%/150%) বাদ দিয়ে নিরাপদ বাউন্ডের ভেতরে উইন্ডো ফিট করা হয়
    let usable_w = (screen_w - 40.0).max(760.0);
    let usable_h = (screen_h - 68.0).max(500.0);
    let target_w = 1180.0_f64.min(usable_w * 0.94);
    let target_h = 720.0_f64.min(usable_h * 0.92);
    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
        target_w, target_h,
    )));
    let _ = win.center();
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn fit_main_window_to_monitor(_app: &AppHandle) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AdminSessionState::default())
        .manage(UserSessionState::default())
        .manage(HomeTunnelState::default())
        .on_window_event(tray_tunnel::handle_window_event)
        .setup(|app| {
            if apply_pending_update_on_startup(app.handle()) {
                std::process::exit(0);
            }
            fit_main_window_to_monitor(app.handle());
            admin::load_persisted_session(app.handle(), &app.state::<AdminSessionState>());
            auth::load_persisted_user_session(app.handle(), &app.state::<UserSessionState>());
            tray_tunnel::init_desktop_tray_and_tunnel(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            send_chat,
            admin_login,
            admin_verify_totp,
            admin_dashboard,
            admin_logout,
            user_login,
            user_logout,
            user_session,
            proxy_api_request,
            secure_get,
            secure_set,
            secure_remove,
            submit_feedback,
            synthesize_speech,
            get_app_runtime_info,
            local_browser_fetch,
            get_home_tunnel_status,
            set_home_tunnel_enabled,
            get_pending_update,
            clear_pending_update,
            stage_silent_update,
            apply_staged_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running the SupremeAI application");
}

#[cfg(test)]
mod tests {
    use super::{model_id, process_sse_line};

    #[test]
    fn model_selection_is_allowlisted() {
        assert_eq!(model_id("supremeai/openrouter"), "supremeai/openrouter");
        assert_eq!(model_id("supremeai/groq"), "supremeai/groq");
        assert_eq!(model_id("unexpected"), "auto");
    }

    #[test]
    fn event_stream_extracts_token_and_conversation_id() {
        let mut text = String::new();
        let mut conversation_id = None;
        let token = process_sse_line(
            "data: {\"conversation_id\":\"conv-1\",\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}",
            &mut text,
            &mut conversation_id,
        );
        assert_eq!(token.as_deref(), Some("hello"));
        assert_eq!(text, "hello");
        assert_eq!(conversation_id.as_deref(), Some("conv-1"));
    }
}
