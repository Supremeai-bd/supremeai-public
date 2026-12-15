use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use futures_util::StreamExt;
use minisign_verify::{Error as MinisignError, PublicKey, Signature};
use reqwest::redirect::Policy as RedirectPolicy;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::secure_vault::sha256_hex_file;

const MAX_BINARY_BYTES: u64 = 350 * 1024 * 1024;
const MIN_BINARY_BYTES: u64 = 100 * 1024;
const MAX_REDIRECT_HOPS: usize = 5;
const PENDING_UPDATE_FILE: &str = "pending_update.json";

// Matches `src-tauri/tauri.conf.json` `plugins.updater.pubkey` (key id 7737150C6DD07250).
const DEFAULT_UPDATER_PUBKEY_B64: &str =
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDc3MzcxNTBDNkREMDcyNTAKUldSUWN0QnREQlUzZHlMbStZL0gzVng2V2tZTWpPTkd4b2x3N0dGcksvUVJTbmszRzltQWcxY3MK";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRuntimeInfo {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub is_windows: bool,
    pub is_android: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUpdateRecord {
    pub version: String,
    pub tag: String,
    pub file_path: String,
    pub file_name: String,
    pub url: String,
    pub staged_at: String,
    // বাংলা মন্তব্য: স্টার্টআপে অযাচাইকৃত বাইনারি রান প্রতিরোধে SHA-256 ও Ed25519 সিগনেচার বাধ্যতামূলক (fail-closed)।
    pub sha256: String,
    pub signature: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdateInfo {
    pub file_path: String,
    pub file_name: String,
    pub version: String,
    pub size_bytes: u64,
    pub already_cached: bool,
    pub pending_on_next_startup: bool,
    pub sha256: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyUpdateResult {
    pub launched: bool,
    pub silent: bool,
    pub mode: String,
    pub message: String,
}

pub fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .split('-')
        .next()
        .unwrap_or("0.0.0");
    let mut parts = cleaned.split('.').map(|part| part.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub fn semver_gt(candidate: &str, current: &str) -> bool {
    parse_semver(candidate) > parse_semver(current)
}

// বাংলা মন্তব্য: কেবল অফিসিয়াল GitHub Release asset ডাউনলোড পাথ অনুমোদন করা হচ্ছে; সাধারণ রেপো/ইস্যু URL বা অন্য অরিজিন নিষিদ্ধ (Issue #303)।
pub fn is_allowed_release_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return false;
    }
    let Ok(parsed) = Url::parse(trimmed) else {
        return false;
    };
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed.host_str() != Some("github.com")
    {
        return false;
    }
    let Some(segments) = parsed.path_segments() else {
        return false;
    };
    let parts: Vec<&str> = segments.collect();
    if parts.len() != 6 {
        return false;
    }
    let owner = parts[0];
    let repo = parts[1];
    let releases_kw = parts[2];
    let download_kw = parts[3];
    let release_tag = parts[4];
    let asset_name = parts[5];

    if owner != "Supremeai-bd"
        || (repo != "supremeai-public" && repo != "supremeai")
        || releases_kw != "releases"
        || download_kw != "download"
        || release_tag.is_empty()
        || release_tag.contains("..")
    {
        return false;
    }
    sanitize_file_name(asset_name).is_ok()
}

// বাংলা মন্তব্য: রিডাইরেক্ট চেইনে কেবল অফিসিয়াল GitHub Release ও GitHub Asset CDN হোস্ট পিন করা হচ্ছে (Issue #303)।
pub fn is_allowed_redirect_url(url: &Url) -> bool {
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return false;
    }
    match url.host_str() {
        Some("github.com") => is_allowed_release_url(url.as_str()),
        Some("objects.githubusercontent.com") | Some("release-assets.githubusercontent.com") => {
            true
        }
        _ => false,
    }
}

pub fn sanitize_file_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 160 || trimmed.contains("..") {
        return Err("Invalid installer file name.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
    {
        return Err("Installer file name contains disallowed characters.".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.ends_with(".exe") || lower.ends_with(".msi") || lower.ends_with(".apk")) {
        return Err("Only .exe, .msi, or .apk installers can be staged.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn has_valid_binary_header(file_name: &str, bytes: &[u8]) -> bool {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".exe") {
        bytes.len() >= 2 && &bytes[..2] == b"MZ"
    } else if lower.ends_with(".apk") {
        bytes.len() >= 2 && &bytes[..2] == b"PK"
    } else if lower.ends_with(".msi") {
        bytes.len() >= 4 && bytes[..4] == [0xD0, 0xCF, 0x11, 0xE0]
    } else {
        false
    }
}

// বাংলা মন্তব্য: SHA-256 চেকসাম ঐচ্ছিক রাখা যাবে না — অনুপস্থিত বা অবৈধ হলে fail-closed ত্রুটি রিটার্ন করবে (Issue #303)।
pub fn normalize_sha256_hex(raw: Option<&str>) -> Result<String, String> {
    let val = match raw {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => {
            return Err(
                "Expected SHA-256 checksum is required for update verification.".to_string(),
            );
        }
    };
    let lower = val.to_ascii_lowercase();
    if lower.len() != 64 || !lower.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err("Expected SHA-256 checksum must be a 64-character hex string.".to_string());
    }
    Ok(lower)
}

pub fn verify_file_sha256(path: &Path, expected: Option<&str>) -> Result<String, String> {
    let expected_lower = normalize_sha256_hex(expected)?;
    let actual = sha256_hex_file(path)?;
    if actual.to_ascii_lowercase() != expected_lower {
        return Err("Downloaded installer failed SHA-256 integrity verification.".to_string());
    }
    Ok(actual)
}

fn active_updater_pubkey_raw() -> &'static str {
    match option_env!("SUPREMEAI_UPDATER_PUBKEY") {
        Some(val) if !val.trim().is_empty() => val.trim(),
        _ => DEFAULT_UPDATER_PUBKEY_B64,
    }
}

pub fn parse_minisign_public_key(raw: &str) -> Result<PublicKey, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Updater Ed25519 public key is empty.".to_string());
    }
    if trimmed.contains('\n') {
        if let Ok(pk) = PublicKey::decode(trimmed) {
            return Ok(pk);
        }
    }
    if let Ok(pk) = PublicKey::from_base64(trimmed) {
        return Ok(pk);
    }
    if let Ok(decoded_bytes) = BASE64.decode(trimmed) {
        if let Ok(decoded_str) = std::str::from_utf8(&decoded_bytes) {
            let inner = decoded_str.trim();
            if let Ok(pk) = PublicKey::decode(inner) {
                return Ok(pk);
            }
            if let Ok(pk) = PublicKey::from_base64(inner) {
                return Ok(pk);
            }
        }
    }
    Err("Invalid updater Ed25519 Minisign public key.".to_string())
}

pub fn parse_minisign_signature(raw: Option<&str>) -> Result<(String, Signature), String> {
    let clean = match raw {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => {
            return Err(
                "Expected Ed25519 release signature is required; unsigned binary execution is blocked."
                    .to_string(),
            );
        }
    };
    if let Ok(sig) = Signature::decode(clean) {
        return Ok((clean.to_string(), sig));
    }
    if let Ok(decoded_bytes) = BASE64.decode(clean) {
        if let Ok(decoded_text) = std::str::from_utf8(&decoded_bytes) {
            if let Ok(sig) = Signature::decode(decoded_text.trim()) {
                return Ok((clean.to_string(), sig));
            }
        }
    }
    Err("Malformed Ed25519 Minisign signature for update package.".to_string())
}

// বাংলা মন্তব্য: ইনস্টলার বাইনারির অফলাইন Ed25519 (Minisign) ক্রিপ্টোগ্রাফিক সিগনেচার যাচাই (fail-closed, Issue #303)।
pub fn verify_file_ed25519_signature(
    path: &Path,
    expected_signature: Option<&str>,
    pubkey_override: Option<&str>,
) -> Result<String, String> {
    let pubkey_str: &str = match pubkey_override {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => active_updater_pubkey_raw(),
    };
    let public_key = parse_minisign_public_key(pubkey_str)?;
    let (normalized_sig, signature) = parse_minisign_signature(expected_signature)?;

    match public_key.verify_stream(&signature) {
        Ok(mut stream_verifier) => {
            let mut file = fs::File::open(path)
                .map_err(|err| format!("Could not open staged installer for signature check: {err}"))?;
            let mut buf = [0u8; 16 * 1024];
            loop {
                let n = file
                    .read(&mut buf)
                    .map_err(|err| format!("Failed reading installer for signature check: {err}"))?;
                if n == 0 {
                    break;
                }
                stream_verifier.update(&buf[..n]);
            }
            stream_verifier
                .finalize()
                .map_err(|_| "Downloaded installer failed Ed25519 signature verification.".to_string())?;
            Ok(normalized_sig)
        }
        Err(MinisignError::UnsupportedLegacyMode) => {
            let bytes = fs::read(path)
                .map_err(|err| format!("Could not read staged installer for signature check: {err}"))?;
            public_key
                .verify(&bytes, &signature, true)
                .map_err(|_| "Downloaded installer failed Ed25519 signature verification.".to_string())?;
            Ok(normalized_sig)
        }
        Err(_) => Err("Downloaded installer failed Ed25519 signature verification.".to_string()),
    }
}

pub fn is_path_inside_updates_dir(updates_dir: &Path, candidate: &Path) -> bool {
    let Ok(canon_dir) = fs::canonicalize(updates_dir) else {
        return false;
    };
    let Ok(canon_candidate) = fs::canonicalize(candidate) else {
        return false;
    };
    canon_candidate.starts_with(&canon_dir) && canon_candidate.is_file()
}

fn updates_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| "Could not resolve app cache directory.".to_string())?;
    let dir = cache_dir.join("updates");
    fs::create_dir_all(&dir).map_err(|err| format!("Failed to prepare updates directory: {err}"))?;
    Ok(dir)
}

fn pending_manifest_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(updates_dir(app)?.join(PENDING_UPDATE_FILE))
}

fn persist_pending_record(app: &AppHandle, record: &PendingUpdateRecord) {
    if let Ok(path) = pending_manifest_path(app) {
        if let Ok(bytes) = serde_json::to_vec_pretty(record) {
            let _ = fs::write(path, bytes);
        }
    }
}

fn read_pending_record(app: &AppHandle) -> Option<PendingUpdateRecord> {
    let path = pending_manifest_path(app).ok()?;
    let bytes = fs::read(&path).ok()?;
    serde_json::from_slice::<PendingUpdateRecord>(&bytes).ok()
}

fn now_epoch_string() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn extract_version_hint(file_name: &str, fallback: &str) -> String {
    if let Some(idx) = file_name.find('_') {
        let rest = &file_name[idx + 1..];
        if let Some(end) = rest.find('_') {
            let candidate = rest[..end].trim();
            if !candidate.is_empty() && candidate.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                return candidate.to_string();
            }
        }
    }
    fallback.trim().trim_start_matches(['v', 'V']).to_string()
}

#[tauri::command]
pub fn get_app_runtime_info(app: AppHandle) -> AppRuntimeInfo {
    AppRuntimeInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        is_windows: cfg!(target_os = "windows"),
        is_android: cfg!(target_os = "android"),
    }
}

#[tauri::command]
pub fn get_pending_update(app: AppHandle) -> Option<PendingUpdateRecord> {
    let dir = updates_dir(&app).ok()?;
    let record = read_pending_record(&app)?;
    let current_version = app.package_info().version.to_string();
    let candidate = PathBuf::from(&record.file_path);

    if !semver_gt(&record.version, &current_version)
        || !is_allowed_release_url(&record.url)
        || !is_path_inside_updates_dir(&dir, &candidate)
        || verify_file_sha256(&candidate, Some(&record.sha256)).is_err()
        || verify_file_ed25519_signature(&candidate, Some(&record.signature), None).is_err()
    {
        let _ = clear_pending_update_files(&app, Some(&record.file_path));
        return None;
    }

    Some(record)
}

#[tauri::command]
pub fn clear_pending_update(app: AppHandle) {
    let existing = read_pending_record(&app);
    let _ = clear_pending_update_files(
        &app,
        existing.as_ref().map(|record| record.file_path.as_str()),
    );
}

fn clear_pending_update_files(app: &AppHandle, staged_file: Option<&str>) -> Result<(), String> {
    let dir = updates_dir(app)?;
    let manifest_path = dir.join(PENDING_UPDATE_FILE);
    if manifest_path.exists() {
        let _ = fs::remove_file(&manifest_path);
    }
    if let Some(file_str) = staged_file {
        let candidate = PathBuf::from(file_str);
        if is_path_inside_updates_dir(&dir, &candidate) {
            let _ = fs::remove_file(candidate);
        }
    }
    Ok(())
}

/// Checks if a validated newer installer was downloaded in an earlier session.
/// On Windows, launches silent NSIS `/S` update + relaunches the updated app before exit.
pub fn apply_pending_update_on_startup(app: &AppHandle) -> bool {
    let Ok(dir) = updates_dir(app) else {
        return false;
    };
    let Some(record) = read_pending_record(app) else {
        return false;
    };

    let current_version = app.package_info().version.to_string();
    if !semver_gt(&record.version, &current_version) || !is_allowed_release_url(&record.url) {
        let _ = clear_pending_update_files(app, Some(&record.file_path));
        return false;
    }

    let candidate = PathBuf::from(&record.file_path);
    if !is_path_inside_updates_dir(&dir, &candidate) {
        let _ = clear_pending_update_files(app, None);
        return false;
    }

    let mut header = [0u8; 4];
    let valid_magic = fs::File::open(&candidate)
        .and_then(|mut f| f.read(&mut header))
        .is_ok_and(|n| has_valid_binary_header(&record.file_name, &header[..n]));
    if !valid_magic {
        let _ = clear_pending_update_files(app, Some(&record.file_path));
        return false;
    }

    // বাংলা মন্তব্য: স্টার্টআপে fail-closed যাচাই — বাধ্যতামূলক SHA-256 এবং Ed25519 সিগনেচার উভয়ই পাস না করলে ইনস্টলার ব্লক ও মুছে ফেলা হয় (Issue #303)।
    if verify_file_sha256(&candidate, Some(&record.sha256)).is_err()
        || verify_file_ed25519_signature(&candidate, Some(&record.signature), None).is_err()
    {
        let _ = clear_pending_update_files(app, Some(&record.file_path));
        return false;
    }

    #[cfg(target_os = "windows")]
    {
        // Clear pending manifest before launching to guarantee no boot loop if interrupted
        if let Ok(manifest_path) = pending_manifest_path(app) {
            let _ = fs::remove_file(manifest_path);
        }

        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let path_str = candidate.to_string_lossy().to_string();
        let lower = path_str.to_ascii_lowercase();
        let escaped_installer = path_str.replace('\'', "''");
        let current_exe_relaunch = std::env::current_exe()
            .ok()
            .map(|exe| exe.to_string_lossy().to_string().replace('\'', "''"))
            .unwrap_or_default();

        let relaunch_stmt = if !current_exe_relaunch.is_empty() {
            format!("; if (Test-Path '{current_exe_relaunch}') {{ Start-Process -FilePath '{current_exe_relaunch}' }}")
        } else {
            String::new()
        };

        let ps_script = if lower.ends_with(".exe") {
            format!(
                "Start-Sleep -Milliseconds 450; Start-Process -FilePath '{escaped_installer}' -ArgumentList '/S' -Wait{relaunch_stmt}"
            )
        } else if lower.ends_with(".msi") {
            format!(
                "Start-Sleep -Milliseconds 450; Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i','{escaped_installer}','/qn','/norestart' -Wait{relaunch_stmt}"
            )
        } else {
            return false;
        };

        if std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                &ps_script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
        {
            return true;
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        // Android / Linux / macOS keep pending_update.json intact so frontend/Android handler can trigger on launch
        let _ = candidate;
    }

    false
}

#[tauri::command]
pub async fn stage_silent_update(
    app: AppHandle,
    url: String,
    file_name: String,
    version: Option<String>,
    tag: Option<String>,
    expected_sha256: Option<String>,
    expected_signature: Option<String>,
) -> Result<StagedUpdateInfo, String> {
    if !is_allowed_release_url(&url) {
        return Err(
            "Update URL must point to an official GitHub Release asset under Supremeai-bd/supremeai-public.".to_string(),
        );
    }
    let clean_name = sanitize_file_name(&file_name)?;
    let expected_hash = normalize_sha256_hex(expected_sha256.as_deref())?;
    let (normalized_sig, _) = parse_minisign_signature(expected_signature.as_deref())?;
    let _ = parse_minisign_public_key(active_updater_pubkey_raw())?;

    let resolved_version = version
        .as_deref()
        .map(|v| v.trim().trim_start_matches(['v', 'V']).to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| extract_version_hint(&clean_name, &app.package_info().version.to_string()));
    let resolved_tag = match tag.as_deref() {
        Some(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => "latest".to_string(),
    };

    let dir = updates_dir(&app)?;
    let final_path = dir.join(&clean_name);

    if let Ok(meta) = fs::metadata(&final_path) {
        if meta.len() >= MIN_BINARY_BYTES && meta.len() <= MAX_BINARY_BYTES {
            if let Ok(mut f) = fs::File::open(&final_path) {
                let mut header = [0u8; 4];
                if let Ok(n) = f.read(&mut header) {
                    if has_valid_binary_header(&clean_name, &header[..n]) {
                        if let (Ok(actual_sha256), Ok(verified_sig)) = (
                            verify_file_sha256(&final_path, Some(&expected_hash)),
                            verify_file_ed25519_signature(&final_path, Some(&normalized_sig), None),
                        ) {
                            let path_str = final_path.to_string_lossy().to_string();
                            persist_pending_record(
                                &app,
                                &PendingUpdateRecord {
                                    version: resolved_version.clone(),
                                    tag: resolved_tag,
                                    file_path: path_str.clone(),
                                    file_name: clean_name.clone(),
                                    url: url.trim().to_string(),
                                    staged_at: now_epoch_string(),
                                    sha256: actual_sha256.clone(),
                                    signature: verified_sig,
                                },
                            );
                            return Ok(StagedUpdateInfo {
                                file_path: path_str,
                                file_name: clean_name,
                                version: resolved_version,
                                size_bytes: meta.len(),
                                already_cached: true,
                                pending_on_next_startup: true,
                                sha256: actual_sha256,
                            });
                        }
                    }
                }
            }
        }
        let _ = fs::remove_file(&final_path);
    }

    // বাংলা মন্তব্য: ডাউনলোড ক্লায়েন্টে কেবল HTTPS ও অনুমোদিত GitHub CDN রিডাইরেক্ট চেইন পিন করা হয়েছে (Issue #303)।
    let redirect_policy = RedirectPolicy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECT_HOPS {
            return attempt.error("Too many HTTP redirects while downloading release asset.");
        }
        if is_allowed_redirect_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("Blocked redirect to untrusted host during release download.")
        }
    });

    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(redirect_policy)
        .timeout(Duration::from_secs(180))
        .user_agent("SupremeAI-Silent-Updater/2.5")
        .build()
        .map_err(|_| "Could not initialize HTTPS update client.".to_string())?;

    let response = client
        .get(url.trim())
        .send()
        .await
        .map_err(|err| format!("Failed to reach release mirror: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Release download returned HTTP {}.",
            response.status().as_u16()
        ));
    }

    let part_path = dir.join(format!("{clean_name}.part"));
    let mut part_file =
        fs::File::create(&part_path).map_err(|err| format!("Failed to open cache file: {err}"))?;

    let mut stream = response.bytes_stream();
    let mut total_bytes: u64 = 0;
    let mut header_checked = false;
    let mut header_buf: Vec<u8> = Vec::with_capacity(4);

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(bytes) => bytes,
            Err(err) => {
                let _ = fs::remove_file(&part_path);
                return Err(format!("Background download interrupted: {err}"));
            }
        };

        if !header_checked {
            let needed = 4usize.saturating_sub(header_buf.len());
            header_buf.extend_from_slice(&chunk[..chunk.len().min(needed)]);
            if header_buf.len() >= 2 {
                if !has_valid_binary_header(&clean_name, &header_buf) {
                    let _ = fs::remove_file(&part_path);
                    return Err("Downloaded payload failed installer magic-byte check.".to_string());
                }
                header_checked = true;
            }
        }

        total_bytes = total_bytes.saturating_add(chunk.len() as u64);
        if total_bytes > MAX_BINARY_BYTES {
            let _ = fs::remove_file(&part_path);
            return Err("Downloaded installer exceeds maximum allowed package size.".to_string());
        }

        if let Err(err) = part_file.write_all(&chunk) {
            let _ = fs::remove_file(&part_path);
            return Err(format!("Failed writing update chunk: {err}"));
        }
    }

    drop(part_file);

    if total_bytes < MIN_BINARY_BYTES {
        let _ = fs::remove_file(&part_path);
        return Err("Downloaded installer is unexpectedly small or incomplete.".to_string());
    }

    let verified_sha256 = match verify_file_sha256(&part_path, Some(&expected_hash)) {
        Ok(digest) => digest,
        Err(err) => {
            let _ = fs::remove_file(&part_path);
            return Err(err);
        }
    };

    let verified_signature = match verify_file_ed25519_signature(&part_path, Some(&normalized_sig), None) {
        Ok(sig) => sig,
        Err(err) => {
            let _ = fs::remove_file(&part_path);
            return Err(err);
        }
    };

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path)
        .map_err(|err| format!("Failed to finalize staged installer: {err}"))?;

    let path_str = final_path.to_string_lossy().to_string();
    persist_pending_record(
        &app,
        &PendingUpdateRecord {
            version: resolved_version.clone(),
            tag: resolved_tag,
            file_path: path_str.clone(),
            file_name: clean_name.clone(),
            url: url.trim().to_string(),
            staged_at: now_epoch_string(),
            sha256: verified_sha256.clone(),
            signature: verified_signature,
        },
    );

    Ok(StagedUpdateInfo {
        file_path: path_str,
        file_name: clean_name,
        version: resolved_version,
        size_bytes: total_bytes,
        already_cached: false,
        pending_on_next_startup: true,
        sha256: verified_sha256,
    })
}

#[tauri::command]
pub async fn apply_staged_update(
    app: AppHandle,
    file_path: String,
) -> Result<ApplyUpdateResult, String> {
    let dir = updates_dir(&app)?;
    let candidate = PathBuf::from(file_path.trim());
    if !is_path_inside_updates_dir(&dir, &candidate) {
        return Err("Staged installer path is invalid or outside the updates cache.".to_string());
    }
    // বাংলা মন্তব্য: ম্যানিফেস্ট রেকর্ড ছাড়া বা SHA-256 / Ed25519 সিগনেচার না মিললে কখনোই ইনস্টলার চালু হবে না (fail-closed, Issue #303)।
    let record = read_pending_record(&app).ok_or_else(|| {
        "Missing verified pending update manifest; refusing unsigned installer execution.".to_string()
    })?;
    let recorded_candidate = PathBuf::from(&record.file_path);
    let same_target = fs::canonicalize(&candidate)
        .and_then(|a| fs::canonicalize(&recorded_candidate).map(|b| a == b))
        .unwrap_or(false);
    if !same_target || !is_allowed_release_url(&record.url) {
        let _ = clear_pending_update_files(&app, Some(&record.file_path));
        return Err("Staged installer does not match the verified pending update record.".to_string());
    }
    if let Err(err) = verify_file_sha256(&candidate, Some(&record.sha256)) {
        let _ = clear_pending_update_files(&app, Some(&record.file_path));
        return Err(err);
    }
    if let Err(err) = verify_file_ed25519_signature(&candidate, Some(&record.signature), None) {
        let _ = clear_pending_update_files(&app, Some(&record.file_path));
        return Err(err);
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(manifest_path) = pending_manifest_path(&app) {
            let _ = fs::remove_file(manifest_path);
        }

        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let path_str = candidate.to_string_lossy().to_string();
        let lower = path_str.to_ascii_lowercase();
        let escaped_ps_path = path_str.replace('\'', "''");
        let current_exe_relaunch = std::env::current_exe()
            .ok()
            .map(|exe| exe.to_string_lossy().to_string().replace('\'', "''"))
            .unwrap_or_default();
        let relaunch_stmt = if !current_exe_relaunch.is_empty() {
            format!("; if (Test-Path '{current_exe_relaunch}') {{ Start-Process -FilePath '{current_exe_relaunch}' }}")
        } else {
            String::new()
        };

        let ps_script = if lower.ends_with(".exe") {
            format!(
                "Start-Sleep -Milliseconds 650; Start-Process -FilePath '{escaped_ps_path}' -ArgumentList '/S' -Wait{relaunch_stmt}"
            )
        } else if lower.ends_with(".msi") {
            format!(
                "Start-Sleep -Milliseconds 650; Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i','{escaped_ps_path}','/qn','/norestart' -Wait{relaunch_stmt}"
            )
        } else {
            return Err("Unsupported Windows update package type.".to_string());
        };

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                &ps_script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|err| format!("Could not launch silent Windows installer: {err}"))?;

        let app_handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            app_handle.exit(0);
        });

        return Ok(ApplyUpdateResult {
            launched: true,
            silent: true,
            mode: "nsis-silent".to_string(),
            message: "Applying cached silent update now. SupremeAI Desktop will relaunch automatically.".to_string(),
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mode = if cfg!(target_os = "android") {
            "android-package"
        } else {
            "manual-package"
        };
        Ok(ApplyUpdateResult {
            launched: false,
            silent: false,
            mode: mode.to_string(),
            message: "Update package downloaded on device. Tap install to complete Android APK update.".to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{
        has_valid_binary_header, is_allowed_redirect_url, is_allowed_release_url,
        normalize_sha256_hex, parse_minisign_public_key, sanitize_file_name, semver_gt,
        verify_file_ed25519_signature, verify_file_sha256, DEFAULT_UPDATER_PUBKEY_B64,
    };
    use reqwest::Url;
    use std::fs;

    #[test]
    fn allowlists_only_official_github_release_asset_paths() {
        assert!(is_allowed_release_url(
            "https://github.com/Supremeai-bd/supremeai-public/releases/download/latest/SupremeAI.Desktop_2.5.0_x64-setup.exe"
        ));
        assert!(is_allowed_release_url(
            "https://github.com/Supremeai-bd/supremeai-public/releases/download/v2.5.3/SupremeAI-Studio-app-universal-release.apk"
        ));
        assert!(!is_allowed_release_url(
            "https://github.com/Supremeai-bd/supremeai-public/issues/1/payload.exe"
        ));
        assert!(!is_allowed_release_url(
            "https://github.com/Supremeai-bd/untrusted-repo/releases/download/v1.0.0/setup.exe"
        ));
        assert!(!is_allowed_release_url(
            "https://supremeai-studio.pages.dev/downloads/app.apk"
        ));
        assert!(!is_allowed_release_url("https://evil.example.com/payload.exe"));
        assert!(!is_allowed_release_url("http://github.com/Supremeai-bd/test.exe"));
    }

    #[test]
    fn pins_redirect_hosts_to_github_release_cdn() {
        let cdn = Url::parse("https://objects.githubusercontent.com/github-production-release-asset/123").unwrap();
        let evil = Url::parse("https://evil.example.com/SupremeAI.Desktop_2.5.0_x64-setup.exe").unwrap();
        assert!(is_allowed_redirect_url(&cdn));
        assert!(!is_allowed_redirect_url(&evil));
    }

    #[test]
    fn rejects_unsafe_file_names() {
        assert!(sanitize_file_name("SupremeAI.Desktop_2.5.0_x64-setup.exe").is_ok());
        assert!(sanitize_file_name("SupremeAI-Studio-app-universal-release.apk").is_ok());
        assert!(sanitize_file_name("../evil.exe").is_err());
        assert!(sanitize_file_name("sub/file.exe").is_err());
        assert!(sanitize_file_name("payload.ps1").is_err());
    }

    #[test]
    fn validates_installer_magic_bytes() {
        assert!(has_valid_binary_header("setup.exe", b"MZ\x90\x00"));
        assert!(!has_valid_binary_header("setup.exe", b"<htm"));
        assert!(has_valid_binary_header("app.apk", b"PK\x03\x04"));
        assert!(!has_valid_binary_header("app.apk", b"<!DO"));
    }

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(semver_gt("2.5.1", "2.5.0"));
        assert!(semver_gt("v2.6.0", "2.5.9"));
        assert!(!semver_gt("2.5.0", "2.5.0"));
        assert!(!semver_gt("2.4.9", "2.5.0"));
    }

    #[test]
    fn enforces_fail_closed_sha256_and_ed25519_verification() {
        let valid = "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD";
        assert_eq!(
            normalize_sha256_hex(Some(valid)).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(normalize_sha256_hex(None).is_err());
        assert!(normalize_sha256_hex(Some("")).is_err());
        assert!(normalize_sha256_hex(Some("not-hex")).is_err());
        assert!(parse_minisign_public_key(DEFAULT_UPDATER_PUBKEY_B64).is_ok());

        let tauri_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let conf_pubkey = tauri_conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
        assert_eq!(DEFAULT_UPDATER_PUBKEY_B64, conf_pubkey);

        let tmp = std::env::temp_dir().join("supremeai_updater_sig_test.bin");
        fs::write(&tmp, b"test").unwrap();
        assert!(verify_file_sha256(&tmp, None).is_err());
        assert!(verify_file_ed25519_signature(&tmp, None, None).is_err());

        let test_pubkey = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3";
        let test_sig = "untrusted comment: signature from minisign secret key\n\
RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\n\
trusted comment: timestamp:1633700835\tfile:test\tprehashed\n\
wLMDjy9FLAuxZ3q4NlEvkgtyhrr0gtTu6KC4KBJdITbbOeAi1zBIYo0v4iTgt8jJpIidRJnp94ABQkJAgAooBQ==";
        assert!(verify_file_ed25519_signature(&tmp, Some(test_sig), Some(test_pubkey)).is_ok());

        fs::write(&tmp, b"tampered").unwrap();
        assert!(verify_file_ed25519_signature(&tmp, Some(test_sig), Some(test_pubkey)).is_err());
        let _ = fs::remove_file(&tmp);
    }
}
