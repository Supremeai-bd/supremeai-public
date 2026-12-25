package com.supremeai.desktop.bridge

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject

/**
 * SupremeAI Notification Bridge — user-permission দরজা (T5b, plan §T5 / OA-007)।
 *
 * বাংলা মন্তব্য: এই service OS-এর **অফিসিয়াল** NotificationListenerService API
 * ব্যবহার করে — ব্যবহারকারী Settings-এ "Notification access" মঞ্জুর করলেই কেবল
 * notification পড়া যায়। কোনো unofficial scraping/API/root নেই। capture হওয়া
 * ইভেন্ট কেবলমাত্র SupremeAI-র T5a sync contract
 * (`POST /api/v1/devices/sync`) দিয়েই যায় — চ্যানেল whitelist inbox registry
 * থেকে আসা apk_bridge সেটের সাথে মিলে।
 */
class NotificationBridgeService : NotificationListenerService() {

    // বাংলা মন্তব্য: apk_bridge চ্যানেল → Android প্যাকেজ whitelist (official user apps)।
    private val channelPackages: Map<String, Set<String>> = mapOf(
        "whatsapp" to setOf("com.whatsapp", "com.whatsapp.w4b"),
        "messenger" to setOf("com.facebook.orca", "com.facebook.mlite"),
        "instagram" to setOf("com.instagram.android"),
        "phone" to setOf(
            "com.google.android.apps.messaging",
            "com.samsung.android.messaging",
            "com.android.mms",
            "com.google.android.dialer",
            "com.samsung.android.dialer"
        )
    )

    override fun onListenerConnected() {
        super.onListenerConnected()
        // বাংলা মন্তব্য: connection হলে pending ইভেন্ট আগে পাঠানোর চেষ্টা (সৎ best-effort)।
        BridgeSyncClient.flush(this)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val channel = channelPackages.entries.firstOrNull { it.value.contains(sbn.packageName) }?.key
            ?: return // বাংলা: whitelist-বাইরের অ্যাপ = আমাদের ব্যবসা নেই।

        if (BridgePrefs.isPaused(this)) return

        // বাংলা মন্তব্য (#7): group-summary ও ongoing নোটিফিকেশন বাদ দিলে duplicate capture কমে।
        val flags = sbn.notification.flags
        if ((flags and Notification.FLAG_GROUP_SUMMARY) != 0 ||
            (flags and Notification.FLAG_ONGOING_EVENT) != 0
        ) {
            return
        }

        val extracted = extract(sbn.notification) ?: return
        if (extracted.optString("text").isEmpty()) return // বাংলা: খালি text — পাঠাই না।

        val event = JSONObject()
            .put("channel", channel)
            .put("kind", "notification")
            .put("text", extracted.optString("text").take(2000))
            .put("occurred_at", java.time.Instant.ofEpochMilli(sbn.postTime).toString())

        BridgeStore.enqueue(this, event)
        BridgeNotifier.offerReplyOption(this, channel, extracted.optString("title"))

        // বাংলা: ব্যাচ মাপ হলে ব্যাকগ্রাউন্ডে sync চেষ্টা (fail-লাউড লগ, ভান নেই)।
        if (BridgeStore.size(this) >= BridgeStore.SYNC_THRESHOLD) {
            BridgeSyncClient.flush(this)
        }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        // বাংলা: মুছে-ফেলা notification আমরা সংরক্ষণ করি না — শুধু ঘটনাই যথেষ্ট।
    }

    // বাংলা মন্তব্য: MessagingStyle (conversation) হলে শেষ বার্তা + sender নাম,
    // নইলে EXTRA_TITLE/EXTRA_TEXT — কোনো অনুমান নেই।
    // (OA-007 restore সংশোধন: TEXT_KEY/SENDER_PERSON_KEY public constant নয় —
    // official পথ getMessagesFromBundleArray() + getText()/getSenderPerson()।)
    @Suppress("DEPRECATION")
    private fun extract(notification: Notification): JSONObject? {
        val extras = notification.extras
        val bundles = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
        if (bundles != null && bundles.isNotEmpty()) {
            val messages = Notification.MessagingStyle.Message.getMessagesFromBundleArray(bundles)
            val last = messages.lastOrNull()
            if (last != null) {
                val text = last.text?.toString().orEmpty()
                val sender = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                    last.senderPerson?.name?.toString().orEmpty()
                } else {
                    last.sender?.toString().orEmpty()
                }
                if (text.isNotBlank()) {
                    val prefix = if (sender.isNotBlank()) "$sender: " else ""
                    return JSONObject().put("text", prefix + text).put("title", sender)
                }
            }
        }
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)
        if (text.isNullOrBlank()) return null
        return JSONObject().put("text", (title?.let { "$it: " } ?: "") + text).put("title", title ?: "")
    }

    companion object {
        // বাংলা: ব্যবহারকারী Settings → Notification access দিয়ে অনুমতি দেবেন —
        // দরজা খোলা আছে কিনা যাচাইয়ের সৎ সাহায্যকারী।
        fun isListenerBound(context: Context): Boolean {
            val set = android.provider.Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners"
            ) ?: return false
            return set.contains(context.packageName)
        }
    }
}
