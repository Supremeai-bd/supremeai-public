package com.supremeai.desktop.bridge

import android.content.Context
import android.content.SharedPreferences

/**
 * Bridge configuration state — সৎ default।
 *
 * বাংলা মন্তব্য: api_base খালি থাকলে bridge **disabled** — কোনো বানানো endpoint,
 * কোনো ভান করা "connected" state নেই। token/device_id pairing সম্পন্ন হলেই
 * কেবল জমা হয় (T5a contract: register → user-confirm → sync)।
 */
object BridgePrefs {
    private const val FILE = "supremeai_bridge"
    private const val KEY_API_BASE = "api_base"
    private const val KEY_TOKEN = "sync_token"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_PAIRING_CODE = "pairing_code"
    private const val KEY_PAUSED = "paused"
    private const val KEY_CONFIRMED = "confirmed_active"

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun apiBase(context: Context): String = prefs(context).getString(KEY_API_BASE, "") ?: ""

    fun setApiBase(context: Context, base: String) {
        prefs(context).edit().putString(KEY_API_BASE, base.trim().trimEnd('/')).apply()
    }

    fun token(context: Context): String = prefs(context).getString(KEY_TOKEN, "") ?: ""

    fun setToken(context: Context, token: String) {
        prefs(context).edit().putString(KEY_TOKEN, token).apply()
    }

    fun deviceId(context: Context): String = prefs(context).getString(KEY_DEVICE_ID, "") ?: ""

    fun setDeviceId(context: Context, id: String) {
        prefs(context).edit().putString(KEY_DEVICE_ID, id).apply()
    }

    fun pairingCode(context: Context): String = prefs(context).getString(KEY_PAIRING_CODE, "") ?: ""

    fun setPairingCode(context: Context, code: String) {
        prefs(context).edit().putString(KEY_PAIRING_CODE, code).apply()
    }

    fun isPaired(context: Context): Boolean =
        apiBase(context).isNotEmpty() && token(context).isNotEmpty() && deviceId(context).isNotEmpty()

    // বাংলা (OA-007): server-এ confirm সফল হলেই true — নিজে থেকে কেউ active হয় না।
    fun setConfirmed(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean(KEY_CONFIRMED, value).apply()
    }

    fun isConfirmed(context: Context): Boolean = prefs(context).getBoolean(KEY_CONFIRMED, false)

    fun isPaused(context: Context): Boolean = prefs(context).getBoolean(KEY_PAUSED, false)

    fun setPaused(context: Context, paused: Boolean) {
        prefs(context).edit().putBoolean(KEY_PAUSED, paused).apply()
    }

    // বাংলা: সম্পূর্ণ নির্লজ্জ reset — ইউজার চাইলে সব সরিয়ে ফেলে, কিছু লুকায় না।
    fun reset(context: Context) {
        prefs(context).edit().clear().apply()
        BridgeStore.clear(context)
    }
}
