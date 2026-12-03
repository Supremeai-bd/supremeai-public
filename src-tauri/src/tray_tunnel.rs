use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

use crate::auth::{active_bearer_token, UserSessionState};
use crate::secure_vault::{read_encrypted_json_or_migrate, write_encrypted_json};

const TUNNEL_CONFIG_FILE: &str = "home_tunnel_config.json";
const DEFAULT_RELAY_ORIGIN: &str = "https://supremeai-studio.pages.dev";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedTunnelConfig {
    enabled: bool,
    node_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeTunnelStatus {
    pub supported: bool,
    pub enabled: bool,
    pub connected: bool,
    pub relayed_requests: u64,
    pub node_id: String,
}

pub struct HomeTunnelState {
    pub enabled: AtomicBool,
    pub connected: AtomicBool,
    pub quitting: AtomicBool,
    pub relayed_requests: AtomicU64,
    pub node_id: std::sync::Mutex<String>,
}

impl Default for HomeTunnelState {
    fn default() -> Self {
        Self {
            // বাংলা মন্তব্য: ইউজারের স্পষ্ট অনুমতি (opt-in) ছাড়া ব্যাকগ্রাউন্ডে Home-IP Tunnel চালু হবে না (#377)
            enabled: AtomicBool::new(false),
            connected: AtomicBool::new(false),
            quitting: AtomicBool::new(false),
            relayed_requests: AtomicU64::new(0),
            node_id: std::sync::Mutex::new(String::new()),
        }
    }
}

fn generate_node_id() -> String {
    use rand::RngCore;
    let mut raw = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut raw);
    let mut hex = String::with_capacity(16);
    for b in raw {
        hex.push_str(&format!("{b:02x}"));
    }
    format!("exe-{hex}")
}

fn load_or_init_tunnel_config(app: &AppHandle, state: &HomeTunnelState) {
    let cfg = read_encrypted_json_or_migrate::<PersistedTunnelConfig>(app, TUNNEL_CONFIG_FILE)
        .unwrap_or_else(|| {
            // বাংলা মন্তব্য: নতুন ইনস্টলেশনে ডিফল্টরূপে Home-IP Tunnel বিরত (opt-in false) থাকবে
            let fresh = PersistedTunnelConfig {
                enabled: false,
                node_id: generate_node_id(),
            };
            let _ = write_encrypted_json(app, TUNNEL_CONFIG_FILE, &fresh);
            fresh
        });
    state.enabled.store(cfg.enabled, Ordering::SeqCst);
    if let Ok(mut guard) = state.node_id.lock() {
        *guard = cfg.node_id;
    }
}

fn persist_tunnel_enabled(app: &AppHandle, state: &HomeTunnelState, enabled: bool) {
    let node_id = state
        .node_id
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| generate_node_id());
    let cfg = PersistedTunnelConfig { enabled, node_id };
    let _ = write_encrypted_json(app, TUNNEL_CONFIG_FILE, &cfg);
}

#[tauri::command]
pub fn get_home_tunnel_status(state: State<'_, HomeTunnelState>) -> HomeTunnelStatus {
    let supported = cfg!(not(any(target_os = "android", target_os = "ios")));
    let node_id = state
        .node_id
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    HomeTunnelStatus {
        supported,
        enabled: supported && state.enabled.load(Ordering::Relaxed),
        connected: supported && state.connected.load(Ordering::Relaxed),
        relayed_requests: state.relayed_requests.load(Ordering::Relaxed),
        node_id,
    }
}

#[tauri::command]
pub fn set_home_tunnel_enabled(
    app: AppHandle,
    state: State<'_, HomeTunnelState>,
    enabled: bool,
) -> HomeTunnelStatus {
    state.enabled.store(enabled, Ordering::SeqCst);
    if !enabled {
        state.connected.store(false, Ordering::SeqCst);
    }
    persist_tunnel_enabled(&app, &state, enabled);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    update_tray_tooltip(&app, enabled);
    get_home_tunnel_status(state)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn update_tray_tooltip(app: &AppHandle, enabled: bool) {
    if let Some(tray) = app.tray_by_id("supremeai-tray") {
        let tip = if enabled {
            "SupremeAI Studio — Home-IP Tunnel Enabled"
        } else {
            "SupremeAI Studio — Home-IP Tunnel Paused"
        };
        let _ = tray.set_tooltip(Some(tip));
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn handle_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main" {
        return;
    }
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle();
        let state = app.state::<HomeTunnelState>();
        if !state.quitting.load(Ordering::SeqCst) && state.enabled.load(Ordering::SeqCst) {
            // বাংলা মন্তব্য: এক্সিট না করে Windows System Tray-তে মিনিমাইজ রাখা হচ্ছে যাতে বাইরে থেকেও বাসার Home-IP টানেল সচল থাকে
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn handle_window_event(_window: &tauri::Window, _event: &tauri::WindowEvent) {}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn init_desktop_tray_and_tunnel(app: &AppHandle) {
    load_or_init_tunnel_config(app, &app.state::<HomeTunnelState>());
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn init_desktop_tray_and_tunnel(app: &AppHandle) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let tunnel_state = app.state::<HomeTunnelState>();
    load_or_init_tunnel_config(app, &tunnel_state);
    let initial_enabled = tunnel_state.enabled.load(Ordering::SeqCst);

    if let (Ok(show_item), Ok(tunnel_item), Ok(quit_item)) = (
        MenuItem::with_id(app, "show", "Open SupremeAI Studio", true, None::<&str>),
        MenuItem::with_id(
            app,
            "toggle-tunnel",
            if initial_enabled {
                "Home-IP Tunnel: Enabled"
            } else {
                "Home-IP Tunnel: Paused"
            },
            true,
            None::<&str>,
        ),
        MenuItem::with_id(app, "quit", "Quit SupremeAI", true, None::<&str>),
    ) {
        if let Ok(menu) = Menu::with_items(app, &[&show_item, &tunnel_item, &quit_item]) {
            let tunnel_item_clone = tunnel_item.clone();
            let mut builder = TrayIconBuilder::with_id("supremeai-tray")
                .tooltip(if initial_enabled {
                    "SupremeAI Studio — Home-IP Tunnel Enabled"
                } else {
                    "SupremeAI Studio — Home-IP Tunnel Paused"
                })
                .menu(&menu)
                .menu_on_left_click(false)
                .on_menu_event(move |app_handle, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "toggle-tunnel" => {
                        let st = app_handle.state::<HomeTunnelState>();
                        let next = !st.enabled.load(Ordering::SeqCst);
                        st.enabled.store(next, Ordering::SeqCst);
                        if !next {
                            st.connected.store(false, Ordering::SeqCst);
                        }
                        persist_tunnel_enabled(app_handle, &st, next);
                        let _ = tunnel_item_clone.set_text(if next {
                            "Home-IP Tunnel: Enabled"
                        } else {
                            "Home-IP Tunnel: Paused"
                        });
                        update_tray_tooltip(app_handle, next);
                    }
                    "quit" => {
                        let st = app_handle.state::<HomeTunnelState>();
                        st.quitting.store(true, Ordering::SeqCst);
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(default_icon) = app.default_window_icon() {
                builder = builder.icon(default_icon.clone());
            }
            if let Ok(tray_icon) = builder.build(app) {
                app.manage(tray_icon);
            }
        }
    }

    spawn_home_relay_worker(app.clone());
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn relay_endpoint_url() -> String {
    let origin = std::env::var("SUPREMEAI_STUDIO_URL")
        .ok()
        .filter(|v| v.trim().starts_with("https://"))
        .unwrap_or_else(|| DEFAULT_RELAY_ORIGIN.to_string());
    format!("{}/api/workspace/home-relay", origin.trim().trim_end_matches('/'))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn spawn_home_relay_worker(app: AppHandle) {
    std::thread::spawn(move || {
        let Ok(http_client) = reqwest::Client::builder()
            .https_only(true)
            .timeout(Duration::from_secs(20))
            .build()
        else {
            return;
        };
        let endpoint = relay_endpoint_url();
        // বাংলা মন্তব্য (Issue #1323): ধারাবাহিক idle/ব্যর্থ পোলের সংখ্যা — exponential
        // ব্যাক-অফের ভিত্তি। কাজ পাওয়া গেলেই ০-তে রিসেট হয় (দ্রুত বার্স্ট-ড্রেন বজায় থাকে)।
        let mut consecutive_idle: u32 = 0;

        loop {
            let tunnel_state = app.state::<HomeTunnelState>();
            if tunnel_state.quitting.load(Ordering::Relaxed) {
                break;
            }
            if !tunnel_state.enabled.load(Ordering::Relaxed) {
                tunnel_state.connected.store(false, Ordering::Relaxed);
                consecutive_idle = 0;
                std::thread::sleep(Duration::from_millis(2500));
                continue;
            }

            let user_state = app.state::<UserSessionState>();
            let Some(token) = active_bearer_token(&app, &user_state) else {
                tunnel_state.connected.store(false, Ordering::Relaxed);
                consecutive_idle = 0;
                std::thread::sleep(Duration::from_millis(3000));
                continue;
            };

            let node_id = tunnel_state
                .node_id
                .lock()
                .map(|g| g.clone())
                .unwrap_or_else(|_| "exe-default".to_string());

            let outcome = tauri::async_runtime::block_on(poll_and_execute_once(
                &http_client,
                &endpoint,
                &token,
                &node_id,
                &tunnel_state,
            ));

            // বাংলা মন্তব্য (Issue #1323 root-fix): আগে did_work=false মানেই ছিল
            // ফ্ল্যাট 1.8s রিট্রাই — Idle (স্বাস্থ্যবান, কাজ নেই) আর AuthFailed
            // (মেয়াদোত্তীর্ণ টোকেন, যা নিজে কখনো ঠিক হবে না — এই কোডবেসে
            // টোকেন-রিফ্রেশ পাথ নেই) উভয়ই একই হারে অনন্তকাল পোল করত, একজন
            // ব্যবহারকারীর ডেস্কটপ অ্যাপ একাই Cloudflare-এর ফ্রি-টিয়ার ১,০০,০০০
            // req/day কোটা পোড়াতে পারত (৪৮,০০০/day @ 1.8s)। এখন ধারাবাহিক
            // idle/ব্যর্থতায় 1.8s থেকে exponential ব্যাক-অফ ৩০s ক্যাপ পর্যন্ত;
            // auth-ব্যর্থতা সরাসরি লং-ব্যাক-অফে যায় (রিট্রাই অর্থহীন যতক্ষণ না
            // ব্যবহারকারী আবার লগইন করেন), did_work রিসেট করে দ্রুত বার্স্ট-ড্রেন।
            const BASE_IDLE_DELAY_MS: u64 = 1800;
            const MAX_IDLE_DELAY_MS: u64 = 30_000;
            const AUTH_FAILURE_DELAY_MS: u64 = 30_000;

            let delay_ms = match outcome {
                PollOutcome::DidWork => {
                    consecutive_idle = 0;
                    200
                }
                PollOutcome::Idle | PollOutcome::RequestFailed => {
                    consecutive_idle = consecutive_idle.saturating_add(1);
                    // প্রথম idle মিস-এ base 1.8s (আগের আচরণ অপরিবর্তিত), তারপর দ্বিগুণ হয়ে ৩০s-এ ক্যাপ।
                    BASE_IDLE_DELAY_MS
                        .saturating_mul(1u64 << consecutive_idle.saturating_sub(1).min(5))
                        .min(MAX_IDLE_DELAY_MS)
                }
                PollOutcome::AuthFailed => {
                    consecutive_idle = consecutive_idle.saturating_add(1);
                    AUTH_FAILURE_DELAY_MS
                }
            };
            std::thread::sleep(Duration::from_millis(delay_ms));
        }
    });
}

/// বাংলা মন্তব্য (Issue #1323): আগে এই ফাংশন শুধু bool (did_work) ফেরত দিত —
/// একটি মেয়াদোত্তীর্ণ (401) টোকেন আর সত্যিকার "কোনো কাজ নেই" উভয়ই একই "false"
/// পথে পড়ত, তাই caller দুটোকেই সমান 1.8s পোল-ব্যাক-অফ দিত। একটি এক্সপায়ার্ড
/// টোকেন কখনো নিজে ঠিক হয় না (এই কোডবেসে টোকেন-রিফ্রেশ পাথ নেই) — একই টোকেন
/// দিয়ে 1.8s পর পর অনির্দিষ্টকাল রিট্রাই করা বিনামূল্যে Cloudflare কোটা পোড়ায়
/// (৪৮,০০০ req/day/ব্যবহারকারী)। এখন AuthFailed স্পষ্টভাবে আলাদা — caller এটিকে
/// Idle-এর চেয়ে অনেক বেশি আক্রমণাত্মক ব্যাক-অফ দেয়।
#[cfg(not(any(target_os = "android", target_os = "ios")))]
enum PollOutcome {
    DidWork,
    Idle,
    AuthFailed,
    RequestFailed,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn poll_and_execute_once(
    client: &reqwest::Client,
    endpoint: &str,
    token: &str,
    node_id: &str,
    tunnel_state: &HomeTunnelState,
) -> PollOutcome {
    let poll_res = client
        .post(endpoint)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .json(&json!({
            "action": "worker_poll",
            "nodeId": node_id,
            "deviceName": "SupremeAI Desktop EXE",
            "os": std::env::consts::OS,
        }))
        .send()
        .await;

    let Ok(resp) = poll_res else {
        tunnel_state.connected.store(false, Ordering::Relaxed);
        return PollOutcome::RequestFailed;
    };

    if !resp.status().is_success() {
        tunnel_state.connected.store(false, Ordering::Relaxed);
        let is_auth_failure = matches!(
            resp.status(),
            reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN
        );
        return if is_auth_failure {
            PollOutcome::AuthFailed
        } else {
            PollOutcome::RequestFailed
        };
    }

    tunnel_state.connected.store(true, Ordering::Relaxed);

    let Ok(payload) = resp.json::<Value>().await else {
        return PollOutcome::Idle;
    };
    let Some(job) = payload.get("job").filter(|v| v.is_object()) else {
        return PollOutcome::Idle;
    };
    let Some(job_id) = job.get("id").and_then(Value::as_str) else {
        return PollOutcome::Idle;
    };
    let target_url = job
        .get("targetUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let method = job.get("method").and_then(Value::as_str).map(str::to_string);
    let cookie = job
        .get("cookieHeader")
        .and_then(Value::as_str)
        .map(str::to_string);
    let content_type = job
        .get("contentType")
        .and_then(Value::as_str)
        .map(str::to_string);
    let body = job
        .get("requestBody")
        .and_then(Value::as_str)
        .map(str::to_string);

    let completion_body = match crate::execute_local_browser_fetch(
        target_url,
        method,
        cookie,
        content_type,
        body,
    )
    .await
    {
        Ok(res) => {
            tunnel_state.relayed_requests.fetch_add(1, Ordering::Relaxed);
            json!({
                "action": "worker_complete",
                "jobId": job_id,
                "nodeId": node_id,
                "result": {
                    "status": res.status,
                    "finalUrl": res.final_url,
                    "contentType": res.content_type,
                    "body": res.body,
                    "capturedCookieHeader": res.captured_cookie_header,
                }
            })
        }
        Err(err_msg) => json!({
            "action": "worker_complete",
            "jobId": job_id,
            "nodeId": node_id,
            "error": err_msg,
        }),
    };

    let _ = client
        .post(endpoint)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .json(&completion_body)
        .send()
        .await;

    PollOutcome::DidWork
}
