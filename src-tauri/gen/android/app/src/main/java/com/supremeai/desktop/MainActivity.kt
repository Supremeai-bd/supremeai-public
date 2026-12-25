package com.supremeai.desktop

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognizerIntent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.supremeai.desktop.bridge.BridgePrefs
import com.supremeai.desktop.bridge.BridgeStore
import com.supremeai.desktop.bridge.BridgeSyncClient
import com.supremeai.desktop.bridge.NotificationBridgeService
import org.json.JSONObject

// বাংলা মন্তব্য: অ্যান্ড্রয়েড APK-তে WebView ভয়েস মেসেজ রেকর্ডিং পারমিশন এবং নেটিভ OS স্পিচ-টু-টেক্সট ফলব্যাক ব্রিজ
class SupremeAiAndroidVoiceBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun hasRecordPermission(): Boolean {
    return ContextCompat.checkSelfPermission(
      activity,
      Manifest.permission.RECORD_AUDIO
    ) == PackageManager.PERMISSION_GRANTED
  }

  @JavascriptInterface
  fun requestRecordPermission() {
    activity.runOnUiThread {
      activity.requestMicPermissionFromJs()
    }
  }

  @JavascriptInterface
  fun startOsVoiceRecognition(languageTag: String?) {
    val cleanLang = languageTag?.trim()?.ifEmpty { "en-US" } ?: "en-US"
    activity.runOnUiThread {
      activity.launchNativeSpeechPrompt(cleanLang)
    }
  }
}

// বাংলা মন্তব্য (OA-007): ডিভাইস-ব্রিজ JS ইন্টারফেস — WebView UI (Universal Inbox)
// থেকে pairing: configure (gateway base + user token) → register (server pairing code
// দেয়) → ইউজার code confirm করে → তবেই server device active করে, sync শুরু হয়।
// network কাজ background thread-এ; ফলাফল 'supremeai-device-bridge' CustomEvent-এ
// detail JSON হিসেবে ফেরে। ব্যর্থতা error ফিল্ডে — ভান করা success নেই।
class SupremeAiAndroidDeviceBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun configure(apiBase: String?, token: String?): String {
    BridgePrefs.setApiBase(activity, apiBase ?: "")
    BridgePrefs.setToken(activity, token ?: "")
    return activity.bridgeStateJson()
  }

  @JavascriptInterface
  fun registerDevice() {
    Thread {
      val result = BridgeSyncClient.register(activity)
      val detail = if (result != null) {
        JSONObject().apply {
          put("type", "register-result")
          put("ok", true)
          put("deviceId", result.deviceId)
          put("pairingCode", result.pairingCode)
          put("status", result.status)
        }
      } else {
        JSONObject().apply {
          put("type", "register-result")
          put("ok", false)
          put("error", "Registration failed — check gateway URL and sign-in, then retry.")
        }
      }.toString()
      activity.dispatchWebViewCustomEvent("supremeai-device-bridge", detail)
    }.start()
  }

  @JavascriptInterface
  fun confirmPairing(code: String?) {
    Thread {
      val ok = BridgeSyncClient.confirm(activity, code ?: "")
      val detail = JSONObject().apply {
        put("type", "confirm-result")
        put("ok", ok)
        if (!ok) put("error", "Pairing code not accepted — device stays pending. Read the 6-digit code and retry.")
      }.toString()
      activity.dispatchWebViewCustomEvent("supremeai-device-bridge", detail)
      if (ok) BridgeSyncClient.flush(activity)
    }.start()
  }

  @JavascriptInterface
  fun getState(): String = activity.bridgeStateJson()

  @JavascriptInterface
  fun setPaused(paused: Boolean) {
    BridgePrefs.setPaused(activity, paused)
  }

  @JavascriptInterface
  fun resetBridge() {
    BridgePrefs.reset(activity)
  }

  @JavascriptInterface
  fun openNotificationAccessSettings() {
    activity.runOnUiThread { activity.openNotificationAccessSettings() }
  }

  @JavascriptInterface
  fun requestNotificationPermission() {
    activity.runOnUiThread { activity.requestNotificationPermissionFromJs() }
  }
}

class MainActivity : TauriActivity() {
  private var bridgeAttached = false

  private val micPermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
      val granted = grants[Manifest.permission.RECORD_AUDIO] == true ||
        ContextCompat.checkSelfPermission(
          this,
          Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
      val detail = JSONObject().apply {
        put("granted", granted)
      }.toString()
      dispatchWebViewCustomEvent("supremeai-mic-permission", detail)
    }

  // বাংলা (OA-007): API 33+ POST_NOTIFICATIONS — bridge-এর নিজের reply-option
  // notification দেখানোর জন্য runtime permission (install-time নয়)।
  private val notificationPermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      val detail = JSONObject().apply {
        put("type", "notification-permission")
        put("granted", granted)
      }.toString()
      dispatchWebViewCustomEvent("supremeai-device-bridge", detail)
    }

  private val speechRecognizerLauncher =
    registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
      val matches = if (result.resultCode == Activity.RESULT_OK) {
        result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
      } else {
        null
      }
      val transcript = matches?.firstOrNull()?.trim().orEmpty()
      val detail = JSONObject().apply {
        put("ok", result.resultCode == Activity.RESULT_OK && transcript.isNotEmpty())
        put("transcript", transcript)
        put("cancelled", result.resultCode == Activity.RESULT_CANCELED)
      }.toString()
      dispatchWebViewCustomEvent("supremeai-native-voice-result", detail)
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applySafeSystemBarInsetsAndTransparentWebView()
    forwardShareIntentIfPresent(intent)
    setupBackPressedHandling()
  }

  // বাংলা মন্তব্য: আগে ব্যাক বাটনে সরাসরি অ্যাপ বন্ধ হয়ে যেত; এখন WebView-এর নিজস্ব
  // নেভিগেশন-হিস্টোরি থাকলে আগে পেছনে যায়, না থাকলে স্বাভাবিকভাবে অ্যাপ বন্ধ হয় (Issue #1320)।
  private fun setupBackPressedHandling() {
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val webView = window?.decorView?.let { findWebView(it) }
          if (webView?.canGoBack() == true) {
            webView.goBack()
            return
          }
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
        }
      }
    )
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    forwardShareIntentIfPresent(intent)
  }

  internal fun requestMicPermissionFromJs() {
    if (
      ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED
    ) {
      val detail = JSONObject().apply { put("granted", true) }.toString()
      dispatchWebViewCustomEvent("supremeai-mic-permission", detail)
      return
    }
    micPermissionLauncher.launch(
      arrayOf(
        Manifest.permission.RECORD_AUDIO,
        Manifest.permission.MODIFY_AUDIO_SETTINGS
      )
    )
  }

  internal fun launchNativeSpeechPrompt(languageTag: String) {
    try {
      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, languageTag)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
      }
      speechRecognizerLauncher.launch(intent)
    } catch (ignored: ActivityNotFoundException) {
      val detail = JSONObject().apply {
        put("ok", false)
        put("transcript", "")
        put("error", "SPEECH_ACTIVITY_UNAVAILABLE")
      }.toString()
      dispatchWebViewCustomEvent("supremeai-native-voice-result", detail)
    }
  }

  internal fun bridgeStateJson(): String {
    return JSONObject().apply {
      put("supported", true)
      put("configured", BridgePrefs.apiBase(this@MainActivity).isNotEmpty())
      put("paired", BridgePrefs.isPaired(this@MainActivity))
      put("active", BridgePrefs.isConfirmed(this@MainActivity))
      put("deviceId", BridgePrefs.deviceId(this@MainActivity))
      put("pairingCode", BridgePrefs.pairingCode(this@MainActivity))
      put("listenerBound", NotificationBridgeService.isListenerBound(this@MainActivity))
      put("paused", BridgePrefs.isPaused(this@MainActivity))
      put("queuedEvents", BridgeStore.size(this@MainActivity))
    }.toString()
  }

  internal fun openNotificationAccessSettings() {
    try {
      startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    } catch (ignored: ActivityNotFoundException) {
      try {
        startActivity(Intent(Settings.ACTION_SETTINGS))
      } catch (ignored2: ActivityNotFoundException) {
        // বাংলা: Settings খোলা না গেলে UI-তে সৎ state-ই দেখাবে; crash নয়।
      }
    }
  }

  internal fun requestNotificationPermissionFromJs() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    } else {
      val detail = JSONObject().apply {
        put("type", "notification-permission")
        put("granted", true)
      }.toString()
      dispatchWebViewCustomEvent("supremeai-device-bridge", detail)
    }
  }

  internal fun dispatchWebViewCustomEvent(eventName: String, detailJson: String) {
    val root = window?.decorView ?: return
    val webView = findWebView(root) ?: return
    val script =
      "(function(){var d=$detailJson;window.dispatchEvent(new CustomEvent('$eventName',{detail:d}));})();"
    webView.evaluateJavascript(script, null)
  }

  private fun applySafeSystemBarInsetsAndTransparentWebView() {
    val win = window ?: return
    win.decorView.setBackgroundColor(Color.parseColor("#0B162C"))
    WindowCompat.getInsetsController(win, win.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    val contentView: View = win.decorView.findViewById<View>(android.R.id.content) ?: win.decorView
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentView)
    configureWebViewSurface(attempt = 0)
  }

  private fun configureWebViewSurface(attempt: Int) {
    val root = window?.decorView ?: return
    val webView = findWebView(root)
    if (webView != null) {
      // বাংলা মন্তব্য: অ্যান্ড্রয়েড APK-তে 3D Avatar WebGL ক্যানভাস স্বচ্ছ রাখা ও নেটিভ ভয়েস ব্রিজ যুক্ত করা হয়
      webView.setBackgroundColor(Color.TRANSPARENT)
      webView.settings.mediaPlaybackRequiresUserGesture = false
      if (!bridgeAttached) {
        bridgeAttached = true
        webView.addJavascriptInterface(
          SupremeAiAndroidVoiceBridge(this),
          "__SUPREMEAI_ANDROID_VOICE__"
        )
        // বাংলা (OA-007): ডিভাইস ব্রিজ — একই reload-এ voice + device দুই ইন্টারফেসই পেজ পায়।
        webView.addJavascriptInterface(
          SupremeAiAndroidDeviceBridge(this),
          "__SUPREMEAI_ANDROID_BRIDGE__"
        )
        // বাংলা মন্তব্য: এই ইন্টারফেসটি WebView তৈরি হওয়ার কিছুক্ষণ পর (postDelayed পোলিং লুপে)
        // যুক্ত হয় —ততক্ষণে প্রথম পেজ-লোড শুরু হয়ে গেলে window.__SUPREMEAI_ANDROID_VOICE__
        // সেই পেজে undefined থেকে যেত। একবার reload() করলে ইন্টারফেসসহ পেজ আবার লোড হয়
        // এবং ব্রিজটি নিশ্চিতভাবে উপলব্ধ থাকে (Issue #1320)।
        webView.reload()
      }
      return
    }
    if (attempt < 20) {
      root.postDelayed({ configureWebViewSurface(attempt + 1) }, 250L)
    }
  }

  private fun forwardShareIntentIfPresent(incoming: Intent?) {
    val action = incoming?.action ?: return
    val sharedText: String = when (action) {
      Intent.ACTION_SEND -> incoming.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
      Intent.ACTION_PROCESS_TEXT ->
        incoming.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString().orEmpty()
      else -> return
    }.trim().take(16000)

    if (sharedText.isEmpty()) return

    val sharedTitle = incoming.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty().trim().take(240)
    val payloadJson = JSONObject().apply {
      put("action", action)
      put("title", sharedTitle)
      put("text", sharedText)
    }.toString()

    // Clear extras so configuration changes do not replay the same share payload
    incoming.removeExtra(Intent.EXTRA_TEXT)
    incoming.removeExtra(Intent.EXTRA_PROCESS_TEXT)

    deliverSharePayloadToWebView(payloadJson, attempt = 0)
  }

  private fun deliverSharePayloadToWebView(payloadJson: String, attempt: Int) {
    val root = window?.decorView ?: return
    val webView = findWebView(root)
    if (webView != null) {
      webView.setBackgroundColor(Color.TRANSPARENT)
      val script =
        "(function(){var p=$payloadJson;window.__SUPREMEAI_PENDING_SHARE__=p;" +
          "window.dispatchEvent(new CustomEvent('supremeai-external-share',{detail:p}));})();"
      webView.evaluateJavascript(script, null)
      return
    }
    if (attempt < 15) {
      root.postDelayed({ deliverSharePayloadToWebView(payloadJson, attempt + 1) }, 350L)
    }
  }

  private fun findWebView(view: View?): WebView? {
    if (view == null) return null
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }
}
