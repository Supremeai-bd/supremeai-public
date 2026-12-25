package com.supremeai.desktop.bridge

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput

/**
 * সৎ Direct-Reply দরজা — RemoteInput **আমাদের নিজের** notification-এ।
 *
 * বাংলা মন্তব্য: অন্য অ্যাপের (WhatsApp/Messenger) reply-action-এ ঢোকা
 * সম্ভবও নয়, চেষ্টাও করি না — সেটা OS-এর সীমানা। আমরা capture-হওয়া বার্তার
 * জন্য একটি SupremeAI notification পোস্ট করি যাতে "Reply via SupremeAI"
 * action (RemoteInput) থাকে; ইউজারের লেখা reply এখানে ধরা পড়ে, `kind: "reply"`
 * হিসেবে T5a sync contract-এ যায় — প্রেরণ হয় সেই চ্যানেলের official সামনের
 * পথে (APK native intent), কখনো লুকানো API দিয়ে নয়।
 */
object BridgeNotifier {
    private const val CHANNEL_ID = "supremeai_bridge_replies"
    const val KEY_REPLY_TEXT = "key_reply_text"
    const val ACTION_REPLY = "com.supremeai.desktop.bridge.ACTION_REPLY"
    const val EXTRA_CHANNEL = "extra_channel"
    const val EXTRA_NOTIFY_ID = "extra_notify_id"

    fun offerReplyOption(context: Context, channel: String, title: String) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "SupremeAI replies", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }

        val remoteInput = RemoteInput.Builder(KEY_REPLY_TEXT)
            .setLabel("Send to SupremeAI Inbox")
            .build()

        val replyIntent = Intent(context, ReplyReceiver::class.java).setAction(ACTION_REPLY)
        replyIntent.putExtra(EXTRA_CHANNEL, channel)
        val notifyId = ("bridge" + channel + title).hashCode()
        replyIntent.putExtra(EXTRA_NOTIFY_ID, notifyId)
        val replyPending = PendingIntent.getBroadcast(
            context,
            notifyId,
            replyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        )

        val replyAction = NotificationCompat.Action.Builder(
            android.R.drawable.ic_menu_send, "Send to Inbox", replyPending
        ).addRemoteInput(remoteInput).build()

        val label = if (title.isNullOrBlank()) channel else title
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("SupremeAI Inbox Bridge")
            .setContentText("$label — save a reply draft to SupremeAI Inbox? (optional)")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .addAction(replyAction)
            .build()
        manager.notify(notifyId, notification)
    }
}

/**
 * RemoteInput-এ ইউজারের লেখা reply ধরে `kind: reply` ইভেন্ট queue-তে দেয়।
 */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val results = RemoteInput.getResultsFromIntent(intent) ?: return
        val text = results.getCharSequence(BridgeNotifier.KEY_REPLY_TEXT) ?: return
        if (text.isBlank()) return
        val channel = intent.getStringExtra(BridgeNotifier.EXTRA_CHANNEL) ?: return

        // বাংলা: ইউজারের নিজের ইচ্ছার reply — এটাই সৎ প্রেরণ-পথ।
        val event = org.json.JSONObject()
            .put("channel", channel)
            .put("kind", "reply")
            .put("text", text.toString().take(2000))
            .put("occurred_at", java.time.Instant.now().toString())
        BridgeStore.enqueue(context, event)
        BridgeSyncClient.flush(context)

        // বাংলা: reply নেওয়া হয়েছে — সেই নোটিফিকেশন সৎভাবে বন্ধ।
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancel(intent.getIntExtra(BridgeNotifier.EXTRA_NOTIFY_ID, 0))
    }
}
