package com.supremeai.desktop

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applySafeSystemBarInsetsAndTransparentWebView()
    forwardShareIntentIfPresent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    forwardShareIntentIfPresent(intent)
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
      // বাংলা মন্তব্য: অ্যান্ড্রয়েড APK-তে 3D Avatar WebGL ক্যানভাস স্বচ্ছ রাখতে WebView ব্যাকগ্রাউন্ড স্বচ্ছ করা হয়
      webView.setBackgroundColor(Color.TRANSPARENT)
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
