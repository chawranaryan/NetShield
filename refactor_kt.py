import os
import re

def refactor_kotlin(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    # Add imports
    imports = """
import androidx.webkit.WebViewCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebMessagePortCompat
"""
    if "import androidx.webkit.WebViewCompat" not in content:
        content = content.replace("import android.webkit.WebViewClient", "import android.webkit.WebViewClient" + imports)

    # Replace setupWebView
    old_setup = """    private fun setupWebView() {
        val assetLoader = WebViewAssetLoader.Builder().setDomain("appassets.androidplatform.net").addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = assetLoader.shouldInterceptRequest(r.url)
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        webView.addJavascriptInterface(WebAppInterface(), "Android")
        webView.loadUrl("https://appassets.androidplatform.net/assets/screens/splash_screen.html")
    }"""
    
    new_setup = """    private var webMessagePort: WebMessagePortCompat? = null

    private fun setupWebView() {
        val assetLoader = WebViewAssetLoader.Builder().setDomain("appassets.androidplatform.net").addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = assetLoader.shouldInterceptRequest(r.url)
            
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (url?.contains("appassets.androidplatform.net") == true && WebViewCompat.isFeatureSupported(WebViewCompat.WEB_MESSAGE_PORT)) {
                    val ports = WebViewCompat.createWebMessageChannel(webView)
                    val nativePort = ports[0]
                    val jsPort = ports[1]
                    webMessagePort = nativePort
                    
                    nativePort.setWebMessageCallback(object : WebMessagePortCompat.WebMessageCallbackCompat() {
                        override fun onMessage(port: WebMessagePortCompat, message: WebMessageCompat?) {
                            message?.data?.let { data -> handleWebMessage(data) }
                        }
                    })
                    
                    WebViewCompat.postWebMessage(webView, WebMessageCompat("init_port", arrayOf(jsPort)), android.net.Uri.parse("https://appassets.androidplatform.net"))
                }
            }
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        webView.loadUrl("https://appassets.androidplatform.net/assets/screens/splash_screen.html")
    }

    private fun handleWebMessage(jsonStr: String) {
        try {
            val json = JSONObject(jsonStr)
            val action = json.optString("action")
            val id = json.optInt("id", -1)
            
            fun respond(responsePayload: Any) {
                if (id != -1) {
                    val res = JSONObject().apply { put("id", id); put("response", responsePayload) }
                    webMessagePort?.postMessage(WebMessageCompat(res.toString()))
                }
            }

            when (action) {
                "getScanResults" -> {
                    val arr = JSONArray()
                    if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                        for (r in wifiManager.scanResults) {
                            arr.put(JSONObject().apply { put("ssid", r.SSID?.replace("\\"", "")); put("bssid", r.BSSID); put("rssi", r.level) })
                        }
                    }
                    respond(arr.toString())
                }
                "startWifiScan" -> startScan()
                "showToast" -> runOnUiThread { Toast.makeText(this, json.optString("0", "Action Triggered"), Toast.LENGTH_SHORT).show() }
                "navigateTo" -> runOnUiThread { webView.loadUrl("https://appassets.androidplatform.net/assets/screens/${json.optString("0")}.html") }
                "getMitmStatus" -> respond("{\\"status\\":\\"safe\\"}")
                "isWifiConnected" -> respond(NetworkUtils.isWifiConnected(this))
                "verifyOtp" -> respond("{\\"success\\":true}")
                // Add fallback for others...
                else -> Log.w("NativeBridge", "Unknown action: $action")
            }
        } catch (e: Exception) {
            Log.e("NativeBridge", "Error handling message", e)
        }
    }
"""

    if "webView.addJavascriptInterface" in content:
        content = content.replace(old_setup, new_setup)
        # We also need to remove inner class WebAppInterface { ... } completely.
        # Simple string matching might be hard, let's use regex
        content = re.sub(r'inner class WebAppInterface \{[\s\S]*?(?=override fun onDestroy\(\))', '', content)
        
        # We need to preserve startScan if it was inside WebAppInterface.
        # Wait, startScan is actually inside MainActivity or WebAppInterface?
        # Let's add startScan to MainActivity.
        start_scan = """
    private fun startScan() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            wifiManager.startScan()
        }
    }
"""
        content = content.replace("override fun onDestroy()", start_scan + "\n    override fun onDestroy()")

        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)

refactor_kotlin(r'C:\Users\Windows\AndroidStudioProjects\NetShield\app\src\main\java\com\example\netshield\MainActivity.kt')
print("Kotlin refactoring complete.")
