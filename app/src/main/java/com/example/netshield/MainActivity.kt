package com.example.netshield

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.wifi.WifiManager
import android.os.*
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebSettings
import android.webkit.WebChromeClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.FileReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.random.Random

@Suppress("DEPRECATION")
class MainActivity : FragmentActivity() {

    private lateinit var webView: WebView
    private lateinit var executor: Executor
    private lateinit var biometricPrompt: BiometricPrompt
    private lateinit var promptInfo: BiometricPrompt.PromptInfo
    private lateinit var wifiManager: WifiManager
    private val handler = Handler(Looper.getMainLooper())
    private val toolExecutor = Executors.newFixedThreadPool(20)

    // SECURITY: API Key matching hardened backend (.htaccess / db.php)
    private val API_KEY = "netshield-prod-key-77b2a9c1f"
    private var pendingAuthAction = "login"

    private var isMitmThreatDetected = false
    private var arpIntegrity  = "Verified"
    private var gatewayStatus = "Matching"

    private val securityReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action != "com.example.netshield.SECURITY_ALERT") return
            val message = intent.getStringExtra("message") ?: "Threat Detected"
            isMitmThreatDetected = true
            val escaped = message.replace("'", "\\'").replace("\"", "\\\"")
            runOnUiThread { webView.evaluateJavascript("javascript:if(window.onSecurityAlert) onSecurityAlert('$escaped');", null) }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        webView = findViewById(R.id.webView)
        executor = ContextCompat.getMainExecutor(this)
        wifiManager = getSystemService(WifiManager::class.java)!!

        setupWebView()
        setupBiometricPrompt()
        checkPermissionsAndStartService()

        val alertFilter = IntentFilter("com.example.netshield.SECURITY_ALERT")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) registerReceiver(securityReceiver, alertFilter, RECEIVER_NOT_EXPORTED)
        else registerReceiver(securityReceiver, alertFilter)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (webView.canGoBack()) webView.goBack() else finish() }
        })
    }

    private fun setupWebView() {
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
    }

    private fun checkPermissionsAndStartService() {
        val perms = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_WIFI_STATE, Manifest.permission.CHANGE_WIFI_STATE, Manifest.permission.INTERNET)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) perms += listOf(Manifest.permission.NEARBY_WIFI_DEVICES, Manifest.permission.POST_NOTIFICATIONS)
        val needed = perms.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isNotEmpty()) ActivityCompat.requestPermissions(this, needed.toTypedArray(), 1001)
        else startSecurityService()
    }

    private fun startSecurityService() = ContextCompat.startForegroundService(this, Intent(this, SecurityService::class.java))

    private fun setupBiometricPrompt() {
        biometricPrompt = BiometricPrompt(this, executor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) = runOnUiThread { webView.evaluateJavascript("javascript:if(window.onBiometricSuccess) onBiometricSuccess();", null) }
            override fun onAuthenticationFailed() = runOnUiThread { webView.evaluateJavascript("javascript:if(window.onBiometricFailed) onBiometricFailed();", null) }
        })
        promptInfo = BiometricPrompt.PromptInfo.Builder().setTitle("Identity Check").setSubtitle("Secure Matrix Access").setNegativeButtonText("Cancel").build()
    }

    inner class WebAppInterface {
        private val authPrefs get() = getSharedPreferences("NetShieldAuth", Context.MODE_PRIVATE)

        @JavascriptInterface
        fun isWifiConnected(): Boolean = NetworkUtils.isWifiConnected(this@MainActivity)

        @JavascriptInterface
        fun showToast(msg: String) = runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show() }

        @JavascriptInterface
        fun navigateTo(screen: String) = runOnUiThread { webView.loadUrl("https://appassets.androidplatform.net/assets/screens/$screen.html") }

        @JavascriptInterface
        fun navigateBack() = runOnUiThread { if (webView.canGoBack()) webView.goBack() else navigateTo("login_screen") }

        @JavascriptInterface
        fun performSignup(name: String, email: String, pass: String) {
            pendingAuthAction = "signup"
            val payload = JSONObject().apply { put("action", "signup"); put("name", name); put("email", email); put("password", pass) }
            toolExecutor.execute {
                val res = syncRequest("auth_api.php", payload)
                runOnUiThread {
                    if (res?.optBoolean("success") == true) {
                        authPrefs.edit().putString("user_email", email.trim().lowercase()).apply()
                        navigateTo("otp_verification")
                    } else showToast(res?.optString("error") ?: "Server Error")
                }
            }
        }

        @JavascriptInterface
        fun performLogin(email: String, pass: String) {
            pendingAuthAction = "login"
            val payload = JSONObject().apply { put("action", "login"); put("email", email); put("password", pass) }
            toolExecutor.execute {
                val res = syncRequest("auth_api.php", payload)
                runOnUiThread {
                    if (res?.optBoolean("success") == true) {
                        authPrefs.edit().putString("user_email", email.trim().lowercase()).apply()
                        navigateTo("otp_verification")
                    } else showToast(res?.optString("error") ?: "Access Denied")
                }
            }
        }

        @JavascriptInterface
        fun verifyOtp(code: String): String {
            val email = authPrefs.getString("user_email", "") ?: ""
            // FIXED: Explicitly send action=verify_otp and otp_action=signup/login
            val payload = JSONObject().apply {
                put("action", "verify_otp")
                put("otp_action", pendingAuthAction)
                put("email", email)
                put("otp", code.trim())
            }

            val res = syncRequest("auth_api.php", payload)

            if (res?.optBoolean("success") == true) {
                val token = res.optString("session_token")
                authPrefs.edit().putString("session_token", token).putString("current_user", email).apply()
                runOnUiThread { showToast("Verified"); navigateTo("home_safe_status") }
                return "{\"success\":true}"
            } else {
                val error = res?.optString("error") ?: "Verification Failed"
                runOnUiThread { showToast(error) }
                return "{\"success\":false, \"error\":\"$error\"}"
            }
        }

        private fun syncRequest(endpoint: String, payload: JSONObject): JSONObject? {
            var conn: HttpURLConnection? = null
            return try {
                val url = URL("${BuildConfig.API_BASE_URL}/$endpoint")
                conn = url.openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.connectTimeout = 20000 // Support slow SMTP handshakes
                conn.readTimeout = 20000

                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("X-API-KEY", API_KEY)

                val token = authPrefs.getString("session_token", "")
                if (!token.isNullOrEmpty()) conn.setRequestProperty("X-Session-Token", token)

                conn.outputStream.use { it.write(payload.toString().toByteArray()) }
                val response = (if (conn.responseCode == 200) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
                JSONObject(response)
            } catch (e: Exception) {
                Log.e("NetShieldSync", "Request Failed: ${e.message}")
                null
            } finally { conn?.disconnect() }
        }

        @JavascriptInterface
        fun getMitmStatus(): String {
            return JSONObject().apply {
                put("threatDetected", isMitmThreatDetected)
                put("ssid", NetworkUtils.getWifiSsid(this@MainActivity))
                put("arpStatus", arpIntegrity)
                put("gatewayStatus", gatewayStatus)
                put("riskLevel", if (isMitmThreatDetected) "High" else "Low")
            }.toString()
        }

        @JavascriptInterface
        fun startScan() = runOnUiThread { navigateTo("scan_networks_screen") }

        @JavascriptInterface
        fun getCurrentUser(): String {
            val email = authPrefs.getString("current_user", "")
            return JSONObject().apply { put("name", "Operative"); put("email", email) }.toString()
        }
    }

    override fun onDestroy() {
        try { unregisterReceiver(securityReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(scanResultsReceiver) } catch (_: Exception) {}
        super.onDestroy()
    }
}
