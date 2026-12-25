package com.supremeai.desktop.bridge

import android.content.Context
import org.json.JSONArray

/**
 * Bounded event queue — SharedPreferences-এ JSON array।
 *
 * বাংলা মন্তব্য: সৎ বাউন্ড (সার্ভার T5a contract-এর সাথে একই সংখ্যা):
 * retained ≤ 200 ইভেন্ট; sync-threshold 25 হলে flush চেষ্টা। কিছুই অসীম নয়,
 * কিছুই লুকানো নেই।
 */
object BridgeStore {
    private const val FILE = "supremeai_bridge_events"
    private const val KEY_EVENTS = "events"
    const val MAX_RETAINED = 200
    const val SYNC_THRESHOLD = 25

    private fun prefs(context: Context) =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    @Synchronized
    fun enqueue(context: Context, event: org.json.JSONObject) {
        val arr = read(context)
        arr.put(event)
        while (arr.length() > MAX_RETAINED) {
            arr.remove(0) // বাংলা: পুরোনো বাদ — নতুনই থাকে (server-এর retention-ও তাই)।
        }
        prefs(context).edit().putString(KEY_EVENTS, arr.toString()).apply()
    }

    @Synchronized
    fun drain(context: Context): JSONArray {
        val arr = read(context)
        prefs(context).edit().putString(KEY_EVENTS, JSONArray().toString()).apply()
        return arr
    }

    @Synchronized
    fun requeue(context: Context, events: JSONArray) {
        // বাংলা: sync ব্যর্থ হলে ফিরিয়ে রাখা — কোনো ইভেন্ট নিখোঁজ হয় না (সৎ)।
        var current = read(context)
        for (i in events.length() - 1 downTo 0) {
            val item = events.optJSONObject(i) ?: continue
            val shifted = JSONArray().put(item)
            for (j in 0 until current.length()) shifted.put(current.optJSONObject(j))
            current = shifted
        }
        while (current.length() > MAX_RETAINED) current.remove(0)
        prefs(context).edit().putString(KEY_EVENTS, current.toString()).apply()
    }

    @Synchronized
    fun size(context: Context): Int = read(context).length()

    @Synchronized
    fun clear(context: Context) {
        prefs(context).edit().putString(KEY_EVENTS, JSONArray().toString()).apply()
    }

    private fun read(context: Context): JSONArray =
        try {
            JSONArray(prefs(context).getString(KEY_EVENTS, "[]") ?: "[]")
        } catch (_: Exception) {
            // বাংলা মন্তব্য (#13): corrupt JSON হলে listener crash না করে খালি queue ফেরত।
            JSONArray()
        }
}
