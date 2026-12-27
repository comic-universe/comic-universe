package com.comic_universe

import android.graphics.Color
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private val safeArea = SafeArea()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Android 16 ignores the next three lines and always draws the page under its bars.
    WindowCompat.setDecorFitsSystemWindows(window, true)
    window.statusBarColor = Color.BLACK
    window.navigationBarColor = Color.BLACK
    // The app is always dark: light icons, also when the device uses a light theme.
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
  }

  /** Runs before the page loads, so the page finds the interface from its first script. */
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(safeArea, "CuSafeArea")
    // The webview's own insets: what really covers it. Zero where the system keeps it clear.
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val density = view.resources.displayMetrics.density
      val sizes = listOf(bars.top, bars.right, bars.bottom, bars.left)
        .joinToString(",") { (it / density).toString() }
      if (sizes != safeArea.sizes) {
        safeArea.sizes = sizes
        webView.evaluateJavascript("window.dispatchEvent(new Event('cu-safe-area'))", null)
      }
      ViewCompat.onApplyWindowInsets(view, insets)
    }
  }

  /** What the system bars and the camera cover, in CSS pixels: "top,right,bottom,left". */
  private class SafeArea {
    @Volatile var sizes = "0,0,0,0"

    @JavascriptInterface
    fun get(): String = sizes
  }
}
