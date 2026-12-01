package com.supremeai.desktop

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    forwardShareIntentIfPresent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    forwardShareIntentIfPresent(intent)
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
