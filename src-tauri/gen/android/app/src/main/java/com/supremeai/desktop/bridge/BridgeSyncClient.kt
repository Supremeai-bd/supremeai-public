package com.supremeai.desktop.bridge

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * T5a sync contract client — কেবল SupremeAI backend-এর সাথে কথা বলে।
 *
 * বাংলা মন্তব্য: endpoints (monorepo `core/api/routes/devices.py`):
 *   POST {base}/api/v1/devices/register  → pending_pairing + pairing_code
 *   POST {base}/api/v1/devices/{id}/confirm → ইউজার-নিশ্চিত pairing (active)
 *   POST {base}/api/v1/devices/sync      → ইভেন্ট-ব্যাচ (শুধু active device)
 * Auth: `Authorization: Bearer <token>` — ইউজারের নিজের SupremeAI session token।
 * fail-লাউড: ব্যর্থতায় requeue + Log.w — কোনো ভান করা success নেই।
 */
object BridgeSyncClient {
    private const val TAG = "SupremeAIBridge"
    private const val TIMEOUT_MS = 15000

    // বাংলা: নতুন device নিবন্ধন — deterministic device_id সার্ভার বানায়;
    // pairing_code রাখা হয় যাতে ইউজার অ্যাপ UI থেকে confirm করতে পারেন।
    fun register(context: Context, platform: String = "android"): PairingResult? {
        val base = BridgePrefs.apiBase(context)
        if (base.isEmpty()) return null
        val body = JSONObject()
            .put("platform", platform)
            .put("label", android.os.Build.MODEL ?: "android-device")
            .put("app_version", appVersion(context))
        val json = post(context, "$base/api/v1/devices/register", body) ?: return null
        val id = json.optString("device_id")
        val code = json.optString("pairing_code")
        val status = json.optString("status")
        if (id.isEmpty() || code.isEmpty()) return null
        BridgePrefs.setDeviceId(context, id)
        BridgePrefs.setPairingCode(context, code)
        return PairingResult(deviceId = id, pairingCode = code, status = status)
    }

    // বাংলা: pairing confirm — ৬-ডিজিট code সঠিক হলেই সার্ভার device-কে active করে;
    // এটাই user-permission মুহূর্ত (কোনো ডিভাইস নিজেকে active করতে পারে না)।
    fun confirm(context: Context, code: String): Boolean {
        val base = BridgePrefs.apiBase(context)
        val id = BridgePrefs.deviceId(context)
        if (base.isEmpty() || id.isEmpty()) return false
        val json = post(context, "$base/api/v1/devices/$id/confirm", JSONObject().put("code", code))
            ?: return false
        val active = json.optString("status") == "active"
        if (active) BridgePrefs.setConfirmed(context, true)
        return active
    }

    // বাংলা (OA-007 restore, 2026-12-24): caller-থ্রেডে network নয় — listener/receiver
    // callback থেকে সরাসরি ডাকলেও কাজ background thread-এ হয়।
    fun flush(context: Context) {
        Thread { flushBlocking(context) }.start()
    }

    // বাংলা: queued ইভেন্ট পাঠানো — ব্যর্থ হলে সব requeue (কিছু হারায় না)।
    fun flushBlocking(context: Context) {
        if (!BridgePrefs.isPaired(context)) return
        val events = BridgeStore.drain(context)
        if (events.length() == 0) return
        val body = JSONObject().put("device_id", BridgePrefs.deviceId(context)).put("events", events)
        val json = post(context, "${BridgePrefs.apiBase(context)}/api/v1/devices/sync", body)
        if (json == null) {
            BridgeStore.requeue(context, events)
            Log.w(TAG, "sync failed — ${events.length()} events requeued (honest failure)")
            return
        }
        Log.i(
            TAG,
            "synced: accepted=${json.optInt("accepted")} rejected=${json.optInt("rejected")}"
        )
    }

    private fun appVersion(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
    } catch (e: Exception) {
        ""
    }

    // বাংলা: zero-dependency HTTP (HttpURLConnection) — নতুন gradle dependency নেই।
    private fun post(context: Context, url: String, body: JSONObject): JSONObject? {
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            val token = BridgePrefs.token(context)
            if (token.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            conn.disconnect()
            if (code in 200..299 && text.isNotEmpty()) JSONObject(text) else {
                Log.w(TAG, "HTTP $code from $url — ${text.take(200)}")
                null
            }
        } catch (e: Exception) {
            Log.w(TAG, "POST $url failed: ${e.message}")
            null
        }
    }
}

data class PairingResult(val deviceId: String, val pairingCode: String, val status: String)
