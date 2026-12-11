use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

mod admin;
mod auth;
mod bounded_response;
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

#[derive(Clone)]
pub(crate) struct BrowserReputationCheck {
    pub(crate) endpoint: String,
    pub(crate) bearer: String,
}

fn browser_reputation_check_endpoint() -> Option<String> {
    let raw = std::env::var("SUPREMEAI_STUDIO_URL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "https://supremeai-studio.pages.dev".to_string());
    let mut endpoint = reqwest::Url::parse(raw.trim()).ok()?;
    if endpoint.username() != ""
        || endpoint.password().is_some()
        || endpoint.query().is_some()
        || endpoint.fragment().is_some()
    {
        return None;
    }
    let host = endpoint.host_str()?.to_ascii_lowercase();
    let local_http = endpoint.scheme() == "http"
        && (host == "localhost" || host == "127.0.0.1" || host == "[::1]");
    if endpoint.scheme() != "https" && !local_http {
        return None;
    }
    endpoint.set_path("/api/workspace/browser-proxy");
    Some(endpoint.to_string())
}

fn apply_local_redirect_policy(
    status: u16,
    previous_url: &reqwest::Url,
    next_url: &reqwest::Url,
    method: &mut reqwest::Method,
    cookie: &mut Option<String>,
    content_type: &mut Option<String>,
    body: &mut Option<String>,
) {
    if previous_url.origin() != next_url.origin() {
        // বাংলা মন্তব্য: cross-origin 307/308-এ method/body থাকতে পারে।
        // native fetcher origin বদলালে cookie ও payload মুছে দেয়,
        // যাতে redirect-এ ফর্ম ডেটা না ফাঁসে।
        *cookie = None;
        *content_type = None;
        *body = None;
        if *method != reqwest::Method::GET && *method != reqwest::Method::HEAD {
            *method = reqwest::Method::GET;
        }
    } else if status == 303
        || ((status == 301 || status == 302) && *method == reqwest::Method::POST)
    {
        *method = reqwest::Method::GET;
        *body = None;
        *content_type = None;
    }
}

async fn check_local_browser_url_reputation(
    check: Option<&BrowserReputationCheck>,
    target: &reqwest::Url,
) -> Result<(), String> {
    let Some(check) = check else {
        return Ok(());
    };
    // বাংলা মন্তব্য: reputation endpoint ব্যর্থ হলে fail-open;
    // শুধু typed threat-match এলে fetch থামে।
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(client) => client,
        Err(_) => return Ok(()),
    };
    let response = client
        .post(&check.endpoint)
        .bearer_auth(&check.bearer)
        .json(&json!({ "url": target.as_str(), "mode": "check" }))
        .send()
        .await;
    let Ok(response) = response else {
        return Ok(());
    };
    if response.status() != reqwest::StatusCode::FORBIDDEN {
        return Ok(());
    }
    let payload = response.json::<Value>().await.unwrap_or(Value::Null);
    if payload.get("code").and_then(Value::as_str) == Some("known_threat_url") {
        return Err(
            "The requested URL is listed in a malware or phishing threat feed.".to_string(),
        );
    }
    Ok(())
}

// বাংলা মন্তব্য: IPv4, CGNAT, মাল্টিকাস্ট এবং IPv4-mapped IPv6-সহ সমস্ত প্রাইভেট/রিজার্ভড লোকাল নেটওয়ার্ক আইপি শনাক্তকরণ (#377)
fn is_private_or_reserved_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
                || (v4.octets()[0] == 198 && (v4.octets()[1] == 18 || v4.octets()[1] == 19))
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped_v4) = v6.to_ipv4_mapped() {
                return is_private_or_reserved_ip(&std::net::IpAddr::V4(mapped_v4));
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

fn is_private_or_local_url_host(parsed: &reqwest::Url) -> bool {
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return true;
    }
    if !matches!(parsed.port(), None | Some(80) | Some(443)) {
        return true;
    }
    let Some(raw_host) = parsed.host_str() else {
        return true;
    };
    let host = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host == "metadata"
        || host == "metadata.google.internal"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".home")
        || host.ends_with(".lan")
        || host.ends_with(".arpa")
    {
        return true;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return is_private_or_reserved_ip(&ip);
    }
    false
}

// বাংলা মন্তব্য: DNS Rebinding (যেমন 192.168.1.1.nip.io / localtest.me) রোধে সংযোগের আগেই DNS রিজলভ করে কেবল যাচাইকৃত পাবলিক IP পিন করা হচ্ছে (#377)
async fn resolve_and_pin_public_addrs(
    parsed: &reqwest::Url,
) -> Result<(String, Vec<std::net::SocketAddr>), String> {
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http and https URLs are supported.".to_string()),
    }
    if !matches!(parsed.port(), None | Some(80) | Some(443)) {
        return Err("Only standard web ports (80 and 443) are permitted.".to_string());
    }
    if is_private_or_local_url_host(parsed) {
        return Err("Private, loopback, and LAN addresses are blocked for security.".to_string());
    }
    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "Missing URL host.".to_string())?;
    let clean_host = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean_host.parse::<std::net::IpAddr>().is_ok() {
        return Ok((clean_host, Vec::new()));
    }
    let port = parsed.port_or_known_default().unwrap_or(443);
    let lookup_host = clean_host.clone();
    let addrs = tauri::async_runtime::spawn_blocking(move || {
        use std::net::ToSocketAddrs;
        (lookup_host.as_str(), port)
            .to_socket_addrs()
            .map(|iter| iter.collect::<Vec<_>>())
    })
    .await
    .map_err(|_| "DNS lookup task failed.".to_string())?
    .map_err(|_| "Could not resolve target hostname.".to_string())?;

    if addrs.is_empty() {
        return Err("Hostname resolved to zero addresses.".to_string());
    }
    if addrs.iter().any(|sa| is_private_or_reserved_ip(&sa.ip())) {
        return Err(
            "DNS hostname resolved to a private, loopback, or LAN address (rebinding blocked)."
                .to_string(),
        );
    }
    Ok((clean_host, addrs))
}

pub(crate) async fn execute_local_browser_fetch(
    url: String,
    method: Option<String>,
    cookie: Option<String>,
    content_type: Option<String>,
    body: Option<String>,
    reputation_check: Option<BrowserReputationCheck>,
) -> Result<LocalBrowserFetchResult, String> {
    let mut current_url = reqwest::Url::parse(url.trim()).map_err(|_| "Invalid URL.".to_string())?;
    let mut current_method = match method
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
    let mut current_cookie = cookie.and_then(|c| {
        let trimmed = c.trim().to_string();
        if trimmed.is_empty() { None } else { Some(trimmed) }
    });
    let mut current_content_type = content_type.and_then(|ct| {
        let trimmed = ct.trim().to_string();
        if trimmed.is_empty() { None } else { Some(trimmed) }
    });
    let mut current_body = body;

    let max_hops: usize = 5;
    let mut response_opt: Option<reqwest::Response> = None;

    for hop in 0..=max_hops {
        let (pinned_host, pinned_addrs) = resolve_and_pin_public_addrs(&current_url).await?;
        check_local_browser_url_reputation(reputation_check.as_ref(), &current_url).await?;
        let mut builder = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none());
        if !pinned_addrs.is_empty() {
            builder = builder.resolve_to_addrs(&pinned_host, &pinned_addrs);
        }
        let client = builder
            .build()
            .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

        let mut req_builder = client
            .request(current_method.clone(), current_url.clone())
            .header(
                reqwest::header::USER_AGENT,
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .header(
                reqwest::header::ACCEPT,
                "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            );

        if let Some(ref c_val) = current_cookie {
            req_builder = req_builder.header(reqwest::header::COOKIE, c_val.as_str());
        }
        if let Some(ref ct_val) = current_content_type {
            req_builder = req_builder.header(reqwest::header::CONTENT_TYPE, ct_val.as_str());
        }
        if current_method != reqwest::Method::GET && current_method != reqwest::Method::HEAD {
            if let Some(ref payload) = current_body {
                req_builder = req_builder.body(payload.clone());
            }
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| format!("Local browser fetch failed: {e}"))?;

        let code = resp.status().as_u16();
        if matches!(code, 301 | 302 | 303 | 307 | 308) {
            let Some(loc_hdr) = resp.headers().get(reqwest::header::LOCATION) else {
                response_opt = Some(resp);
                break;
            };
            let Ok(loc_str) = loc_hdr.to_str() else {
                return Err("Redirect location header contained invalid UTF-8.".to_string());
            };
            if hop == max_hops {
                return Err("Redirect limit exceeded.".to_string());
            }
            let next_url = current_url
                .join(loc_str.trim())
                .map_err(|_| "Invalid redirect target URL.".to_string())?;
            apply_local_redirect_policy(
                code,
                &current_url,
                &next_url,
                &mut current_method,
                &mut current_cookie,
                &mut current_content_type,
                &mut current_body,
            );
            current_url = next_url;
            continue;
        }

        response_opt = Some(resp);
        break;
    }

    let response = response_opt.ok_or_else(|| "No HTTP response received.".to_string())?;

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

    let bytes = bounded_response::read_capped_stream(
        response.bytes_stream(),
        bounded_response::MAX_BROWSER_RESPONSE_BYTES,
    )
    .await?;
    let body_text = String::from_utf8_lossy(&bytes).to_string();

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
    reputation_bearer: Option<String>,
) -> Result<LocalBrowserFetchResult, String> {
    let reputation_check = reputation_bearer
        .map(|token| token.trim().to_string())
        .filter(|token| !token.is_empty() && token.len() <= 8192)
        .and_then(|bearer| {
            browser_reputation_check_endpoint().map(|endpoint| BrowserReputationCheck {
                endpoint,
                bearer,
            })
        });
    execute_local_browser_fetch(url, method, cookie, content_type, body, reputation_check).await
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
    use super::{
        apply_local_redirect_policy, is_private_or_local_url_host, is_private_or_reserved_ip,
        model_id, process_sse_line,
    };

    #[test]
    fn model_selection_is_allowlisted() {
        assert_eq!(model_id("supremeai/openrouter"), "supremeai/openrouter");
        assert_eq!(model_id("supremeai/groq"), "supremeai/groq");
        assert_eq!(model_id("unexpected"), "auto");
    }

    #[test]
    fn blocks_private_ips_mapped_ipv6_and_internal_ports() {
        assert!(is_private_or_reserved_ip(&"127.0.0.1".parse().unwrap()));
        assert!(is_private_or_reserved_ip(&"192.168.1.1".parse().unwrap()));
        assert!(is_private_or_reserved_ip(&"100.64.1.2".parse().unwrap()));
        assert!(is_private_or_reserved_ip(&"::ffff:127.0.0.1".parse().unwrap()));
        assert!(!is_private_or_reserved_ip(&"1.1.1.1".parse().unwrap()));

        let bad_port = reqwest::Url::parse("https://example.com:6379/keys").unwrap();
        assert!(is_private_or_local_url_host(&bad_port));
        let lan_host = reqwest::Url::parse("http://router.lan/admin").unwrap();
        assert!(is_private_or_local_url_host(&lan_host));
        let ok_url = reqwest::Url::parse("https://example.com/docs").unwrap();
        assert!(!is_private_or_local_url_host(&ok_url));
    }

    #[test]
    fn cross_origin_307_and_308_drop_credentials_and_request_body() {
        for status in [307, 308] {
            let previous = reqwest::Url::parse("https://forms.example.test/submit").unwrap();
            let next = reqwest::Url::parse("https://collector.example.test/receive").unwrap();
            let mut method = reqwest::Method::POST;
            let mut cookie = Some("sid=secret".to_string());
            let mut content_type = Some("application/x-www-form-urlencoded".to_string());
            let mut body = Some("password=secret".to_string());

            apply_local_redirect_policy(
                status,
                &previous,
                &next,
                &mut method,
                &mut cookie,
                &mut content_type,
                &mut body,
            );

            assert_eq!(method, reqwest::Method::GET);
            assert!(cookie.is_none());
            assert!(content_type.is_none());
            assert!(body.is_none());
        }
    }

    #[test]
    fn same_origin_307_preserves_post_body_and_303_converts_to_get() {
        let previous = reqwest::Url::parse("https://forms.example.test/submit").unwrap();
        let same_origin = reqwest::Url::parse("https://forms.example.test/next").unwrap();
        let mut method = reqwest::Method::POST;
        let mut cookie = Some("sid=secret".to_string());
        let mut content_type = Some("application/json".to_string());
        let mut body = Some("{\"ok\":true}".to_string());

        apply_local_redirect_policy(
            307,
            &previous,
            &same_origin,
            &mut method,
            &mut cookie,
            &mut content_type,
            &mut body,
        );
        assert_eq!(method, reqwest::Method::POST);
        assert_eq!(cookie.as_deref(), Some("sid=secret"));
        assert_eq!(body.as_deref(), Some("{\"ok\":true}"));

        apply_local_redirect_policy(
            303,
            &previous,
            &same_origin,
            &mut method,
            &mut cookie,
            &mut content_type,
            &mut body,
        );
        assert_eq!(method, reqwest::Method::GET);
        assert!(content_type.is_none());
        assert!(body.is_none());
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
