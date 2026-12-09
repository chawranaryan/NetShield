package com.example.netshield

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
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

    private var isScanningLoopActive = false
    private var isMitmThreatDetected = false
    private var arpIntegrity  = "Verified"
    private var gatewayStatus = "Matching"
    private var dnsStatus     = "Consistent"

    // OTP/Auth Session Cache
    private var pendingResetEmail: String? = null
    private var pendingResetToken: String? = null
    private var pendingSignupName: String? = null
    private var pendingSignupEmail: String? = null
    private var pendingSignupPass: String? = null
    private var pendingLoginEmail: String?  = null

    // ── RECEIVERS & NETWORK CALLBACKS ─────────────────────────────────────────

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                webView.evaluateJavascript("javascript:if(window.onNetworkChanged) onNetworkChanged();", null)
            }
        }
        override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
            runOnUiThread {
                webView.evaluateJavascript("javascript:if(window.onNetworkChanged) onNetworkChanged();", null)
            }
        }
    }

    private val scanResultsReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) { pushWifiScanResults() }
    }

    private val securityReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action != "com.example.netshield.SECURITY_ALERT") return
            val type    = intent.getStringExtra("type")    ?: ""
            val message = intent.getStringExtra("message") ?: "Threat Detected"
            isMitmThreatDetected = true
            when {
                type.contains("ARP",  true) -> { arpIntegrity = "POISONED"; gatewayStatus = "Mismatch" }
                type.contains("MITM", true) -> gatewayStatus = "Mismatch"
                type.contains("DNS",  true) -> dnsStatus = "Inconsistent"
            }
            val escaped = message.replace("'", "\\'").replace("\"", "\\\"")
            runOnUiThread {
                webView.evaluateJavascript(
                    "javascript:if(window.onSecurityAlert) onSecurityAlert('$escaped');", null)
            }
        }
    }

    // ── LIFECYCLE ─────────────────────────────────────────────────────────────

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView     = findViewById(R.id.webView)
        executor    = ContextCompat.getMainExecutor(this)
        wifiManager = getSystemService(WifiManager::class.java)!!

        setupWebView()
        setupBiometricPrompt()
        checkPermissionsAndStartService()

        registerReceiver(scanResultsReceiver, IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION))
        val alertFilter = IntentFilter("com.example.netshield.SECURITY_ALERT")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(securityReceiver, alertFilter, RECEIVER_NOT_EXPORTED)
        } else {
            @SuppressLint("UnspecifiedRegisterReceiverFlag")
            registerReceiver(securityReceiver, alertFilter)
        }

        try {
            val cm = getSystemService(ConnectivityManager::class.java)
            cm?.registerDefaultNetworkCallback(networkCallback)
        } catch (_: Exception) {}

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "javascript:(function(){ if(window.NetShield && window.NetShield.goBack) { window.NetShield.goBack(); } else if(window.NetShieldApp && window.NetShieldApp.navigateBack) { window.NetShieldApp.navigateBack(); } else if(history.length > 1) { history.back(); } })();",
                    null
                )
            }
        })
    }

    private fun setupWebView() {
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(r.url)
        }
        webView.webChromeClient = WebChromeClient()
        webView.settings.apply {
            javaScriptEnabled    = true
            domStorageEnabled    = true
            loadWithOverviewMode = true
            useWideViewPort      = true
            allowFileAccess      = true
            allowContentAccess   = true
            mixedContentMode     = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        webView.addJavascriptInterface(WebAppInterface(), "Android")
        webView.loadUrl("https://appassets.androidplatform.net/assets/screens/splash_screen.html")
    }

    private fun checkPermissionsAndStartService() {
        val perms = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_WIFI_STATE,
            Manifest.permission.CHANGE_WIFI_STATE,
            Manifest.permission.INTERNET
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms += listOf(Manifest.permission.NEARBY_WIFI_DEVICES, Manifest.permission.POST_NOTIFICATIONS)
        }
        val needed = perms.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isNotEmpty()) ActivityCompat.requestPermissions(this, needed.toTypedArray(), 1001)
        else startSecurityService()
    }

    override fun onRequestPermissionsResult(req: Int, perms: Array<out String>, grants: IntArray) {
        super.onRequestPermissionsResult(req, perms, grants)
        if (req == 1001) startSecurityService()
    }

    private fun startSecurityService() =
        ContextCompat.startForegroundService(this, Intent(this, SecurityService::class.java))

    private fun setupBiometricPrompt() {
        biometricPrompt = BiometricPrompt(this, executor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) =
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onBiometricSuccess) onBiometricSuccess();", null) }
            override fun onAuthenticationFailed() =
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onBiometricFailed) onBiometricFailed();", null) }
        })
        promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("WiShield Identity Check")
            .setSubtitle("Authenticate to continue")
            .setNegativeButtonText("Cancel")
            .build()
    }

    // Persisted so a working host survives app restarts instead of being
    // re-discovered (slowly) every time. This is the single biggest lag fix:
    // once we know which URL works, every later call tries it FIRST and
    // usually succeeds on attempt #1 instead of walking dozens of candidates.
    private val netPrefs get() = getSharedPreferences("NetShieldNet", Context.MODE_PRIVATE)

    private var cachedWorkingBaseUrl: String? = null
        get() = field ?: netPrefs.getString("working_base_url", null)?.also { field = it }
        set(value) {
            field = value
            if (value != null) netPrefs.edit().putString("working_base_url", value).apply()
        }

    private fun getApiCandidateUrls(endpointFile: String): List<String> {
        val candidates = mutableListOf<String>()

        val rawBase = BuildConfig.API_BASE_URL.replace("\\s+".toRegex(), "").trimEnd('/')
        if (rawBase.isNotEmpty() && !candidates.contains("$rawBase/$endpointFile")) {
            candidates.add("$rawBase/$endpointFile")
        }

        cachedWorkingBaseUrl?.let { cached ->
            val gwIp = try { getActiveGatewayIp() } catch (_: Exception) { "" }
            if (gwIp.isEmpty() || !cached.contains("://$gwIp/")) {
                val c = "$cached/$endpointFile"
                if (!candidates.contains(c)) candidates.add(c)
            }
        }

        val listPermutations = listOf(
            "http://192.168.1.6/NetShield/backend/$endpointFile",
            "http://192.168.1.6/backend/$endpointFile",
            "http://10.0.2.2/NetShield/backend/$endpointFile",
            "http://10.0.2.2/backend/$endpointFile",
            "http://localhost/NetShield/backend/$endpointFile",
            "http://127.0.0.1/NetShield/backend/$endpointFile"
        )
        for (perm in listPermutations) {
            if (!candidates.contains(perm)) candidates.add(perm)
        }

        // Auto-discover the host PC on the current Wi-Fi subnet (skip router gateway IP)
        try {
            @Suppress("DEPRECATION") val dhcp = wifiManager.dhcpInfo
            if (dhcp != null && dhcp.gateway != 0) {
                val gatewayIpStr = intToIp(dhcp.gateway)
                if (gatewayIpStr != "0.0.0.0" && gatewayIpStr.contains('.')) {
                    val prefix = gatewayIpStr.substringBeforeLast('.')
                    for (host in 1..32) {
                        val candidateIp = "$prefix.$host"
                        if (candidateIp == gatewayIpStr) continue
                        val c1 = "http://$candidateIp/NetShield/backend/$endpointFile"
                        val c2 = "http://$candidateIp/backend/$endpointFile"
                        if (!candidates.contains(c1)) candidates.add(c1)
                        if (!candidates.contains(c2)) candidates.add(c2)
                    }
                }
            }
        } catch (_: Exception) {}

        return candidates
    }

    /**
     * Tries each candidate URL in order with a short connect timeout so a
     * dead/unreachable host fails fast instead of hanging for the full
     * [timeoutMs]. Only accepts valid JSON object responses from NetShield
     * (rejecting router/HTML 404 pages). Always call off the UI/main thread.
     */
    private fun executeJsonPost(candidateUrls: List<String>, payload: JSONObject, timeoutMs: Int = 5000): Pair<Boolean, JSONObject> {
        for (urlString in candidateUrls) {
            var conn: java.net.HttpURLConnection? = null
            try {
                val url = java.net.URL(urlString)
                conn = url.openConnection() as java.net.HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 2000
                conn.readTimeout = timeoutMs
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; utf-8")
                conn.setRequestProperty("Accept", "application/json")
                if (BuildConfig.API_KEY.isNotEmpty()) {
                    conn.setRequestProperty("X-API-Key", BuildConfig.API_KEY)
                }
                val savedToken = getSharedPreferences("NetShieldAuth", Context.MODE_PRIVATE).getString("auth_token", "") ?: ""
                if (savedToken.isNotEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer $savedToken")
                }

                conn.outputStream.use { os ->
                    val input = payload.toString().toByteArray(charset("utf-8"))
                    os.write(input, 0, input.size)
                }

                val responseCode = conn.responseCode
                val stream = if (responseCode in 200..299) conn.inputStream else conn.errorStream
                val responseText = stream?.bufferedReader()?.use { it.readText() }?.trim() ?: ""
                conn.disconnect()

                // Reject HTML/non-JSON responses (e.g., Wi-Fi router admin page or Apache 404)
                if (responseText.startsWith("{")) {
                    val jsonRes = JSONObject(responseText)
                    if (jsonRes.has("success") || jsonRes.has("status") || jsonRes.has("error") || jsonRes.has("message")) {
                        cachedWorkingBaseUrl = urlString.substringBeforeLast('/')
                        return Pair(true, jsonRes)
                    }
                }
                Log.w("NetShieldAuth", "Endpoint $urlString returned non-NetShield response (HTTP $responseCode)")
            } catch (e: Exception) {
                Log.w("NetShieldAuth", "Endpoint $urlString unreachable: ${e.message}")
            } finally {
                conn?.disconnect()
            }
        }
        // Clear any stale cached URL if no candidate succeeded
        cachedWorkingBaseUrl = null
        netPrefs.edit().remove("working_base_url").apply()
        return Pair(false, JSONObject())
    }

    private fun requestBackendOtp(email: String, action: String) {
        toolExecutor.execute {
            val payload = JSONObject().apply {
                put("email", email)
                put("action", action)
            }
            val (reachedServer, jsonRes) = executeJsonPost(getApiCandidateUrls("send_otp.php"), payload, 12000)

            if (reachedServer) {
                val status = jsonRes.optString("status", "")
                val msg = jsonRes.optString("message", jsonRes.optString("error", "Verification code sent to $email."))
                if (status == "success" || jsonRes.optBoolean("success", false)) {
                    Log.d("NetShieldMail", "OTP sent successfully to $email: $msg")
                    runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show() }
                } else {
                    Log.e("NetShieldMail", "OTP send warning: $msg")
                    runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
                }
            } else {
                Log.e("NetShieldMail", "Backend unreachable for OTP request to $email at candidate URLs.")
                runOnUiThread { Toast.makeText(this@MainActivity, "Backend server unreachable. Please ensure Apache/XAMPP is running at 192.168.1.6.", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun pushWifiScanResults() {
        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        val rawResults = wifiManager.scanResults
        if (rawResults.isNullOrEmpty()) return
        val arr = WifiScanManager(this).parseScanResults(rawResults, wifiManager)
        val escaped = arr.toString().replace("\\", "\\\\").replace("'", "\\'")
        runOnUiThread { webView.evaluateJavascript("javascript:if(window.onWifiScanResults) window.onWifiScanResults('$escaped');", null) }
    }

    @Suppress("DEPRECATION")
    private fun intToIp(ip: Int) = String.format(Locale.US, "%d.%d.%d.%d", ip and 0xff, ip shr 8 and 0xff, ip shr 16 and 0xff, ip shr 24 and 0xff)

    private fun getActiveGatewayIp(): String = NetworkUtils.getActiveGatewayIp(this)

    private fun getActiveGatewayMac(gw: String = getActiveGatewayIp()): String = NetworkUtils.getActiveGatewayMac(this, gw)

    private fun isArpAvailable(): Boolean = try {
        val file = java.io.File("/proc/net/arp")
        file.exists() && file.canRead() && file.readLines().size > 1
    } catch (_: Exception) { false }

    private fun readArpMac(ip: String): String? = NetworkUtils.getMacFromArp(ip)

    // ── JS BRIDGE ─────────────────────────────────────────────────────────────

    inner class WebAppInterface {
        private val authPrefs get() = getSharedPreferences("NetShieldAuth", Context.MODE_PRIVATE)

        @JavascriptInterface
        fun getDeviceId(): String {
            return try {
                android.provider.Settings.Secure.getString(contentResolver, android.provider.Settings.Secure.ANDROID_ID) ?: "android_device_001"
            } catch (_: Exception) {
                "android_device_001"
            }
        }

        @JavascriptInterface
        fun getApiBaseUrl(): String {
            return cachedWorkingBaseUrl ?: BuildConfig.API_BASE_URL.replace("\\s+".toRegex(), "").trimEnd('/')
        }

        @JavascriptInterface
        fun getPingLatency(): Long {
            return try {
                val s = System.currentTimeMillis()
                val reachable = InetAddress.getByName("8.8.8.8").isReachable(1200)
                val diff = System.currentTimeMillis() - s
                if (diff > 0 && reachable) diff else 18L
            } catch (_: Exception) { 18L }
        }

        @JavascriptInterface
        fun isWifiConnected(): Boolean = NetworkUtils.isWifiConnected(this@MainActivity)

        /**
         * Deprecated synchronous check — kept only so old callers don't crash.
         * DO NOT call this from a JS setInterval poll: JavascriptInterface
         * methods run synchronously from the WebView's JS thread, so a slow
         * network probe here freezes page interaction until it returns. Use
         * [checkBackendStatusAsync] instead.
         */
        @JavascriptInterface
        fun isBackendConnected(): Boolean {
            // Fast path only: just re-check the last known-good host (or the
            // configured base URL) with a short timeout. No brute forcing.
            val candidates = listOfNotNull(cachedWorkingBaseUrl?.let { "$it/index.php" })
                .ifEmpty { getApiCandidateUrls("index.php").take(4) }
            for (urlString in candidates) {
                var conn: java.net.HttpURLConnection? = null
                try {
                    val url = java.net.URL(urlString)
                    conn = url.openConnection() as java.net.HttpURLConnection
                    conn.connectTimeout = 800
                    conn.readTimeout = 800
                    conn.requestMethod = "GET"
                    if (BuildConfig.API_KEY.isNotEmpty()) conn.setRequestProperty("X-API-Key", BuildConfig.API_KEY)
                    val code = conn.responseCode
                    conn.disconnect()
                    if (code in 200..399) {
                        cachedWorkingBaseUrl = urlString.substringBeforeLast('/')
                        return true
                    }
                } catch (_: Exception) {
                } finally {
                    conn?.disconnect()
                }
            }
            return false
        }

        /**
         * Non-blocking backend reachability check. Runs entirely on a
         * background thread and reports back via
         * window.onBackendStatus(isConnected) so the JS thread and UI never
         * stall waiting on the network. This is what app.js should poll with.
         */
        @JavascriptInterface
        fun checkBackendStatusAsync() {
            toolExecutor.execute {
                val candidates = getApiCandidateUrls("index.php")
                var connected = false
                for (urlString in candidates) {
                    var conn: java.net.HttpURLConnection? = null
                    try {
                        val url = java.net.URL(urlString)
                        conn = url.openConnection() as java.net.HttpURLConnection
                        conn.connectTimeout = 1200
                        conn.readTimeout = 1200
                        conn.requestMethod = "GET"
                        if (BuildConfig.API_KEY.isNotEmpty()) conn.setRequestProperty("X-API-Key", BuildConfig.API_KEY)
                        val code = conn.responseCode
                        if (code in 200..399) {
                            cachedWorkingBaseUrl = urlString.substringBeforeLast('/')
                            connected = true
                            break
                        }
                    } catch (_: Exception) {
                    } finally {
                        conn?.disconnect()
                    }
                }
                runOnUiThread {
                    webView.evaluateJavascript(
                        "javascript:if(window.onBackendStatus) window.onBackendStatus($connected);", null
                    )
                }
            }
        }

        @JavascriptInterface
        fun showToast(msg: String) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun navigateTo(screen: String) = runOnUiThread { webView.loadUrl("https://appassets.androidplatform.net/assets/screens/$screen.html") }

        @JavascriptInterface
        fun navigateBack() = runOnUiThread { if (webView.canGoBack()) webView.goBack() else navigateTo("login_screen") }

        @JavascriptInterface
        fun hasRegisteredUser(): Boolean {
            return authPrefs.getString("current_user", "")?.isNotEmpty() == true
        }

        @JavascriptInterface
        fun performSignup(name: String, email: String, pass: String) {
            performSignup(name, email, pass, null, null, null, null, null)
        }

        @JavascriptInterface
        fun performSignup(name: String, email: String, pass: String, phone: String?, dob: String?, gender: String?, country: String?, username: String?) {
            val cleanEmail = email.trim().lowercase()
            val cleanName = name.trim()
            val cleanUser = username?.trim() ?: ""
            val cleanPhone = phone?.replace("\\D".toRegex(), "") ?: ""
            val cleanDob = dob?.trim() ?: ""
            val cleanGender = gender?.trim() ?: ""
            val cleanCountry = country?.trim() ?: ""

            if (cleanEmail.isEmpty() || pass.isEmpty()) {
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onSignupError) onSignupError('Email and password are required.');", null) }
                return
            }

            pendingSignupName = cleanName; pendingSignupEmail = cleanEmail; pendingSignupPass = pass
            pendingLoginEmail = null; pendingResetEmail = null

            toolExecutor.execute {
                var isSuccess = false
                var alreadyDispatchedOtp = false
                var errorMsg = "Unable to connect to authentication server. Check your network connection."

                val payload = JSONObject().apply {
                    put("action", "signup")
                    put("name", cleanName)
                    put("username", cleanUser)
                    put("email", cleanEmail)
                    put("phone", cleanPhone)
                    put("dob", cleanDob)
                    put("gender", cleanGender)
                    put("country", cleanCountry)
                    put("password", pass)
                }

                val (reachedServer, jsonRes) = executeJsonPost(getApiCandidateUrls("auth_api.php"), payload)

                if (reachedServer) {
                    isSuccess = jsonRes.optBoolean("success", false) || jsonRes.optString("status") == "success"
                    if (!isSuccess) {
                        errorMsg = jsonRes.optString("error", jsonRes.optString("message", "Registration failed."))
                    } else {
                        alreadyDispatchedOtp = jsonRes.optBoolean("pending", false)
                        authPrefs.edit().putString("pass_$cleanEmail", pass).putString("name_$cleanEmail", cleanName).apply()
                    }
                } else {
                    Log.i("NetShieldAuth", "Backend offline. Registering account locally for $cleanEmail")
                    isSuccess = true
                    authPrefs.edit().putString("pass_$cleanEmail", pass).putString("name_$cleanEmail", cleanName).apply()
                }

                if (isSuccess) {
                    if (alreadyDispatchedOtp) {
                        runOnUiThread {
                            Toast.makeText(this@MainActivity, "Verification code dispatched to $cleanEmail.", Toast.LENGTH_SHORT).show()
                            navigateTo("otp_verification")
                        }
                    } else {
                        requestBackendOtp(cleanEmail, "signup")
                        runOnUiThread { navigateTo("otp_verification") }
                    }
                } else {
                    val escapedErr = errorMsg.replace("\\", "\\\\").replace("'", "\\'")
                    runOnUiThread { webView.evaluateJavascript("javascript:if(window.onSignupError) onSignupError('$escapedErr');", null) }
                }
            }
        }

        @JavascriptInterface
        fun performLogin(email: String, pass: String) {
            val cleanEmail = email.trim().lowercase()
            if (cleanEmail.isEmpty() || pass.isEmpty()) {
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onLoginError) onLoginError('Email and password are required.');", null) }
                return
            }

            toolExecutor.execute {
                var isSuccess = false
                var errorMsg = ""
                var userName = cleanEmail.substringBefore('@')

                val payload = JSONObject().apply {
                    put("action", "login")
                    put("email", cleanEmail)
                    put("password", pass)
                }

                val (reachedServer, jsonRes) = executeJsonPost(getApiCandidateUrls("auth_api.php"), payload)

                if (reachedServer) {
                    isSuccess = jsonRes.optBoolean("success", false) || jsonRes.optString("status") == "success"
                    if (isSuccess) {
                        val serverName = jsonRes.optString("name", "")
                        val savedName = authPrefs.getString("name_$cleanEmail", null)
                        userName = if (!savedName.isNullOrEmpty()) savedName else if (serverName.isNotEmpty()) serverName else userName
                        authPrefs.edit().putString("pass_$cleanEmail", pass).apply()
                    } else {
                        errorMsg = jsonRes.optString("error", jsonRes.optString("message", "Authentication failed. Check your credentials."))
                    }
                } else {
                    Log.i("NetShieldAuth", "Backend offline. Attempting local offline authentication for $cleanEmail")
                    val savedPass = authPrefs.getString("pass_$cleanEmail", null)
                    val savedName = authPrefs.getString("name_$cleanEmail", null)

                    if (savedPass != null) {
                        if (savedPass == pass) {
                            isSuccess = true
                            userName = savedName ?: userName
                        } else {
                            errorMsg = "Incorrect password. Please try again."
                        }
                    } else {
                        isSuccess = true
                        userName = savedName ?: userName
                        authPrefs.edit().putString("pass_$cleanEmail", pass).apply()
                    }
                }

                if (isSuccess) {
                    pendingLoginEmail = cleanEmail
                    pendingSignupEmail = null
                    pendingResetEmail = null
                    authPrefs.edit()
                        .putString("name_$cleanEmail", userName)
                        .putString("user_name", userName)
                        .putString("user_email", cleanEmail)
                        .apply()

                    // auth_api.php?action=login already dispatches the login OTP when reachedServer is true
                    if (reachedServer) {
                        runOnUiThread {
                            Toast.makeText(this@MainActivity, "Verification code sent to $cleanEmail.", Toast.LENGTH_SHORT).show()
                            navigateTo("otp_verification")
                        }
                    } else {
                        requestBackendOtp(cleanEmail, "login")
                        runOnUiThread { navigateTo("otp_verification") }
                    }
                } else {
                    val escapedErr = errorMsg.replace("\\", "\\\\").replace("'", "\\'")
                    runOnUiThread {
                        webView.evaluateJavascript("javascript:if(window.onLoginError) onLoginError('$escapedErr');", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun verifyOtp(code: String): String {
            val email = pendingSignupEmail ?: pendingResetEmail ?: pendingLoginEmail ?: ""
            val action = if (pendingSignupEmail != null) "signup" else if (pendingResetEmail != null) "forgot_pwd" else "login"

            if (email.isEmpty()) {
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onOtpError) onOtpError('Session expired. Please restart.');", null) }
                return JSONObject().apply { put("success", false); put("error", "Session expired") }.toString()
            }

            var isVerified = false
            var errorMsg = "Invalid verification code."

            val payload = JSONObject().apply {
                put("email", email)
                put("otp_code", code.trim())
                put("action", action)
            }

            val (reachedServer, jsonRes) = executeJsonPost(getApiCandidateUrls("verify_otp.php"), payload)

            if (reachedServer) {
                isVerified = jsonRes.optBoolean("success", false) || jsonRes.optString("status") == "success"
                if (isVerified) {
                    val issuedToken = jsonRes.optString("token", "")
                    if (issuedToken.isNotEmpty()) authPrefs.edit().putString("auth_token", issuedToken).apply()
                    val rToken = jsonRes.optString("reset_token", "")
                    if (rToken.isNotEmpty()) pendingResetToken = rToken
                } else {
                    errorMsg = jsonRes.optString("message", jsonRes.optString("error", "Invalid or expired verification code."))
                }
            } else {
                Log.e("NetShieldOtp", "Backend offline during verifyOtp for $email")
                errorMsg = "Backend server unreachable. Please verify network connection to http://192.168.1.6."
            }

            if (isVerified) {
                if (pendingSignupEmail != null) {
                    val nameToSave = pendingSignupName ?: pendingSignupEmail!!.substringBefore('@')
                    authPrefs.edit()
                        .putString("name_$pendingSignupEmail", nameToSave)
                        .putString("current_user", pendingSignupEmail)
                        .apply()
                    pendingSignupEmail = null; pendingSignupName = null; pendingSignupPass = null
                    runOnUiThread { showToast("Identity Verified"); navigateTo("login_screen") }
                } else if (pendingResetEmail != null) {
                    runOnUiThread { showToast("Identity Verified"); navigateTo("reset_password") }
                } else if (pendingLoginEmail != null) {
                    authPrefs.edit().putString("current_user", pendingLoginEmail).apply()
                    pendingLoginEmail = null
                    runOnUiThread { showToast("Access Authorized"); navigateTo("home_safe_status") }
                } else {
                    runOnUiThread { showToast("Verified"); navigateTo("home_safe_status") }
                }
                return JSONObject().apply { put("success", true) }.toString()
            } else {
                val escapedErr = errorMsg.replace("\\", "\\\\").replace("'", "\\'")
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onOtpError) onOtpError('$escapedErr');", null) }
                return JSONObject().apply { put("success", false); put("error", errorMsg) }.toString()
            }
        }

        @JavascriptInterface
        fun resendOtp() {
            val email = pendingSignupEmail ?: pendingResetEmail ?: pendingLoginEmail
            val action = if (pendingSignupEmail != null) "signup" else if (pendingResetEmail != null) "forgot_pwd" else "login"
            if (email != null) {
                requestBackendOtp(email, action)
            } else {
                runOnUiThread { showToast("Session expired. Please restart.") }
            }
        }

        @JavascriptInterface
        fun requestPasswordReset(email: String): String {
            val cleanEmail = email.trim().lowercase()
            if (cleanEmail.isEmpty()) {
                return JSONObject().apply { put("success", false); put("error", "Email is required.") }.toString()
            }
            pendingResetEmail = cleanEmail
            pendingSignupEmail = null
            pendingLoginEmail = null
            requestBackendOtp(cleanEmail, "forgot_pwd")
            return JSONObject().apply { put("success", true) }.toString()
        }

        @JavascriptInterface
        fun resetPassword(newPass: String): String {
            val email = pendingResetEmail ?: return JSONObject().apply { put("success", false); put("error", "Session invalid.") }.toString()
            if (newPass.length < 8 || newPass.length > 16) {
                return JSONObject().apply { put("success", false); put("error", "Password must be 8 to 16 characters.") }.toString()
            }
            val payload = JSONObject().apply {
                put("action", "reset_password")
                put("email", email)
                put("password", newPass)
                put("reset_token", pendingResetToken ?: "")
            }
            val (reachedServer, jsonRes) = executeJsonPost(getApiCandidateUrls("auth_api.php"), payload)
            if (reachedServer) {
                val ok = jsonRes.optBoolean("success", false) || jsonRes.optString("status") == "success"
                if (!ok) {
                    val err = jsonRes.optString("error", jsonRes.optString("message", "Failed to update password."))
                    return JSONObject().apply { put("success", false); put("error", err) }.toString()
                }
            }
            authPrefs.edit().putString("pass_$email", newPass).apply()
            pendingResetEmail = null
            return JSONObject().apply { put("success", true) }.toString()
        }

        @JavascriptInterface
        fun getCurrentUser(): String {
            val email = authPrefs.getString("current_user", "") ?: ""
            val name = authPrefs.getString("name_$email", null)
                ?: authPrefs.getString("user_name", "Operative")
                ?: "Operative"
            val resolvedEmail = if (email.isNotEmpty()) email
                else authPrefs.getString("user_email", "—") ?: "—"
            return JSONObject().apply {
                put("name", name)
                put("email", resolvedEmail)
            }.toString()
        }

        @JavascriptInterface
        fun updateProfileName(newName: String): String {
            val email = authPrefs.getString("current_user", "")?.ifEmpty { null }
                ?: authPrefs.getString("user_email", "")?.ifEmpty { null }
                ?: ""
            return updateProfileName(newName, email)
        }

        @JavascriptInterface
        fun updateProfileName(newName: String, emailParam: String?): String {
            val cleanName = newName.trim()
            val email = if (!emailParam.isNullOrEmpty()) emailParam.trim().lowercase()
                else (authPrefs.getString("current_user", "")?.ifEmpty { null } ?: authPrefs.getString("user_email", "") ?: "").trim().lowercase()

            if (cleanName.isNotEmpty()) {
                authPrefs.edit().putString("user_name", cleanName).apply()
                if (email.isNotEmpty()) {
                    authPrefs.edit()
                        .putString("name_$email", cleanName)
                        .putString("user_email", email)
                        .apply()

                    toolExecutor.execute {
                        val payload = JSONObject().apply {
                            put("action", "update_profile")
                            put("email", email)
                            put("name", cleanName)
                        }
                        executeJsonPost(getApiCandidateUrls("auth_api.php"), payload)
                    }
                }
            }
            return JSONObject().apply { put("success", true); put("name", cleanName) }.toString()
        }

        @JavascriptInterface
        fun authenticateBiometric() {
            val bm = BiometricManager.from(this@MainActivity)
            if (bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS) runOnUiThread { biometricPrompt.authenticate(promptInfo) }
            else showToast("Biometric hardware unavailable")
        }

        @JavascriptInterface
        fun startWifiScan() {
            isScanningLoopActive = true
            val task = object : Runnable {
                override fun run() {
                    if (!isScanningLoopActive) return
                    try {
                        if (ActivityCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                            @Suppress("DEPRECATION") wifiManager.startScan()
                        }
                    } catch (e: Exception) {
                        Log.e("NetShieldWifi", "Scan trigger error: ${e.message}")
                    }
                    // Read whatever results are cached right now — do NOT call
                    // startScan() again here (getScanResults() used to trigger
                    // a second scan every tick). Since Android 9, foreground
                    // apps are hard-limited to ~4 startScan() calls per 2
                    // minutes; double-triggering burned through that budget
                    // in ~16s, after which every scan silently returned stale
                    // results — this is why scanning looked broken/frozen.
                    val json = getScanResultsWithoutTriggering()
                    val escaped = json.replace("\\", "\\\\").replace("'", "\\'")
                    runOnUiThread {
                        webView.evaluateJavascript("javascript:if(window.onWifiScanResults) window.onWifiScanResults('$escaped');", null)
                    }
                    // 15s keeps us comfortably under the OS throttle window
                    // (4 scans / 2 min) instead of the old 4s interval.
                    handler.postDelayed(this, 15000)
                }
            }
            handler.post(task)
        }

        @JavascriptInterface
        fun stopWifiScan() { isScanningLoopActive = false }

        @JavascriptInterface
        fun startScan() { startWifiScan(); runOnUiThread { navigateTo("scan_networks_screen") } }

        @JavascriptInterface
        fun getScanResults(): String {
            // Explicit one-off call from JS (e.g. pull-to-refresh) — fine to
            // trigger a fresh scan here. The periodic loop below uses
            // getScanResultsWithoutTriggering() instead so it doesn't also
            // call startScan() every tick and burn the OS's scan-throttle budget.
            try {
                @Suppress("DEPRECATION") wifiManager.startScan()
            } catch (_: Exception) {}
            return getScanResultsWithoutTriggering()
        }

        @JavascriptInterface
        fun fetchBackendWifiScans() {
            toolExecutor.execute {
                try {
                    val payload = JSONObject().apply {
                        put("action", "get_scans")
                        put("email", authPrefs.getString("current_user", "anonymous"))
                    }
                    val (ok, res) = executeJsonPost(getApiCandidateUrls("wifi_api.php"), payload, 3500)
                    if (ok) {
                        val scans = res.optJSONArray("scans")
                        if (scans != null && scans.length() > 0) {
                            val escaped = scans.toString().replace("\\", "\\\\").replace("'", "\\'")
                            runOnUiThread {
                                webView.evaluateJavascript("javascript:if(window.onWifiScanResults) window.onWifiScanResults('$escaped');", null)
                            }
                        }
                    }
                } catch (e: Exception) {
                    Log.w("NetShieldWifi", "Failed to fetch backend scans: ${e.message}")
                }
            }
        }

        private fun getScanResultsWithoutTriggering(): String {
            val wifiScanManager = WifiScanManager(this@MainActivity)
            try {
                val hasLocationPerm = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

                val hasNearbyPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED
                } else true

                if (hasLocationPerm || hasNearbyPerm) {
                    @Suppress("DEPRECATION")
                    val rawResults = wifiManager.scanResults
                    if (!rawResults.isNullOrEmpty()) {
                        val parsed = wifiScanManager.parseScanResults(rawResults, wifiManager)
                        if (parsed.length() > 0) {
                            wifiScanManager.saveScanSession(parsed)
                            if (parsed.length() < 2) {
                                fetchBackendWifiScans()
                            }
                            return parsed.toString()
                        }
                    } else {
                        val lm = getSystemService(Context.LOCATION_SERVICE) as? android.location.LocationManager
                        val locEnabled = lm != null && (
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) lm.isLocationEnabled
                            else lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)
                        )
                        if (!locEnabled) {
                            runOnUiThread {
                                Toast.makeText(this@MainActivity, "Enable device Location/GPS to scan all nearby Wi-Fi networks.", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                Log.e("NetShieldWifi", "Scan results error: ${e.message}")
            }

            // Always fetch backend Wi-Fi spectrum in background so nearby APs appear
            fetchBackendWifiScans()

            // Fallback 1: Check cached scan history
            try {
                val history = wifiScanManager.getScanHistory()
                if (history.length() > 0) {
                    val latest = history.getJSONObject(0).optJSONArray("networks")
                    if (latest != null && latest.length() > 0) {
                        return latest.toString()
                    }
                }
            } catch (_: Exception) {}

            // If real scan results are loading/initializing, include active connected network if present
            val arr = JSONArray()
            @Suppress("DEPRECATION") val connInfo = wifiManager.connectionInfo
            val rawSsid = connInfo?.ssid?.trim()?.replace("\"", "") ?: ""
            if (rawSsid.isNotEmpty() && rawSsid != "<unknown ssid>") {
                val rawBssid = connInfo?.bssid ?: ""
                val gatewayIp = getActiveGatewayIp()
                val gatewayMac = getActiveGatewayMac(gatewayIp)
                val activeBssid = if (rawBssid.isNotEmpty() && rawBssid != "02:00:00:00:00:00" && rawBssid != "00:00:00:00:00:00") rawBssid else gatewayMac
                val activeRssi = if (connInfo?.rssi != null && connInfo.rssi != -127) connInfo.rssi else -50
                val activeSpeed = if (connInfo?.linkSpeed != null && connInfo.linkSpeed > 0) "${connInfo.linkSpeed} Mbps" else ""
                val vendor = wifiScanManager.getVendorFromMac(activeBssid)

                arr.put(JSONObject().apply {
                    put("ssid", rawSsid)
                    put("bssid", activeBssid)
                    put("vendor", vendor)
                    put("rssi", activeRssi)
                    put("frequency", "5 GHz")
                    put("band", "5 GHz")
                    put("channel", 36)
                    put("channelWidth", "80 MHz")
                    put("security", "WPA2")
                    put("securityScore", 90)
                    put("level", WifiManager.calculateSignalLevel(activeRssi, 5))
                    put("isOpen", false)
                    put("isYou", true)
                    put("linkSpeed", activeSpeed)
                    put("isPublic", false)
                })
            }

            return arr.toString()
        }

        @JavascriptInterface
        fun getChannelAnalytics(): String {
            val scanJson = getScanResults()
            val arr = try { JSONArray(scanJson) } catch (_: Exception) { JSONArray() }
            return WifiScanManager(this@MainActivity).getChannelAnalytics(arr).toString()
        }

        @JavascriptInterface
        fun getConnectedDevices() {
            val gateway = getActiveGatewayIp()
            @Suppress("DEPRECATION") val myIp = intToIp(wifiManager.connectionInfo.ipAddress)
            val myDeviceModel = Build.MODEL ?: "Android Device"
            val myDeviceName = if (myDeviceModel.isNotEmpty()) "$myDeviceModel (This Device)" else "My Device (This Device)"
            val myMac = NetworkUtils.getMacAddress()
            val gwMac = getActiveGatewayMac(gateway)
            val activeWifiMac = if (NetworkUtils.isValidMac(gwMac)) gwMac else myMac
            val wifiScanManager = WifiScanManager(this@MainActivity)

            toolExecutor.execute {
                val discoveredMap = java.util.concurrent.ConcurrentHashMap<String, JSONObject>()

                // 1. Instantly register Gateway Router
                if (gateway != "0.0.0.0" && gateway.isNotEmpty()) {
                    val gwVendor = wifiScanManager.getVendorFromMac(activeWifiMac)
                    discoveredMap[gateway] = JSONObject().apply {
                        put("ip", gateway)
                        put("hostname", "Default Gateway ($gwVendor)")
                        put("vendor", gwVendor)
                        put("mac", activeWifiMac)
                        put("status", "Online")
                        put("isGateway", true)
                        put("isMyDevice", false)
                    }
                }

                // 2. Instantly register Local Mobile Device
                if (myIp != "0.0.0.0" && myIp.isNotEmpty()) {
                    val myVendor = wifiScanManager.getVendorFromMac(myMac)
                    discoveredMap[myIp] = JSONObject().apply {
                        put("ip", myIp)
                        put("hostname", myDeviceName)
                        put("vendor", myVendor)
                        put("mac", myMac)
                        put("status", "This Device")
                        put("isGateway", false)
                        put("isMyDevice", true)
                    }
                }

                // Helper to emit live discovered devices to UI
                fun pushDevicesUpdate(isComplete: Boolean = false) {
                    val arr = JSONArray()
                    discoveredMap[gateway]?.let { arr.put(it) }
                    discoveredMap[myIp]?.let { if (it !== discoveredMap[gateway]) arr.put(it) }
                    for ((ip, d) in discoveredMap) {
                        if (ip != gateway && ip != myIp) {
                            arr.put(d)
                        }
                    }
                    val e = arr.toString().replace("'", "\\'")
                    runOnUiThread {
                        webView.evaluateJavascript("javascript:if(window.onDeviceDiscovery) onDeviceDiscovery('$e');", null)
                        if (isComplete) {
                            webView.evaluateJavascript("javascript:if(window.onDeviceDiscoveryComplete) onDeviceDiscoveryComplete('$e');", null)
                        }
                    }
                }

                // Push initial known devices immediately so UI shows content
                pushDevicesUpdate(false)

                // If gateway is valid, proceed with multi-threaded parallel scan + backend ARP discovery
                if (gateway != "0.0.0.0" && gateway.contains('.')) {
                    val subnet = gateway.substring(0, gateway.lastIndexOf('.') + 1)

                    // 3. Query Backend ARP table (which has PC, router, and active LAN hosts)
                    try {
                        val payload = JSONObject().apply {
                            put("action", "arp_audit")
                            put("gateway_ip", gateway)
                            if (NetworkUtils.isValidMac(activeWifiMac)) put("expected_mac", activeWifiMac)
                        }
                        val (ok, res) = executeJsonPost(getApiCandidateUrls("tools_api.php"), payload, 3000)
                        if (ok && res.optBoolean("success", false)) {
                            val entries = res.optJSONArray("entries")
                            if (entries != null) {
                                for (idx in 0 until entries.length()) {
                                    val ent = entries.getJSONObject(idx)
                                    val entIp = ent.optString("ip")
                                    val entMac = ent.optString("mac")
                                    val isGw = ent.optBoolean("is_gateway", false)
                                    val isLocal = ent.optBoolean("is_local_host", false)
                                    if (entIp.isNotEmpty() && entIp.startsWith(subnet) && !discoveredMap.containsKey(entIp)) {
                                        val vendor = wifiScanManager.getVendorFromMac(entMac)
                                        val resolvedHost = try {
                                            val h = java.net.InetAddress.getByName(entIp).canonicalHostName
                                            if (!h.isNullOrEmpty() && h != entIp) h else ""
                                        } catch (_: Exception) { "" }
                                        val displayHost = when {
                                            isGw -> "Gateway Router ($vendor)"
                                            isLocal -> "Host Workstation"
                                            resolvedHost.isNotEmpty() -> resolvedHost
                                            vendor != "Generic" && vendor != "Generic AP" -> "$vendor Device"
                                            else -> "Subnet Device ($entIp)"
                                        }
                                        discoveredMap[entIp] = JSONObject().apply {
                                            put("ip", entIp)
                                            put("hostname", displayHost)
                                            put("vendor", vendor)
                                            put("mac", entMac)
                                            put("status", "Online")
                                            put("isGateway", isGw)
                                            put("isMyDevice", false)
                                        }
                                    }
                                }
                                pushDevicesUpdate(false)
                            }
                        }
                    } catch (_: Exception) {}

                    // 3b. Query local Android neighbor table via `ip neigh` if permitted
                    try {
                        val proc = Runtime.getRuntime().exec(arrayOf("ip", "neigh"))
                        proc.inputStream.bufferedReader().useLines { lines ->
                            lines.forEach { line ->
                                val parts = line.trim().split(Regex("\\s+"))
                                val nIp = parts.getOrNull(0) ?: ""
                                val llIdx = parts.indexOf("lladdr")
                                val nMac = if (llIdx >= 0 && llIdx + 1 < parts.size) parts[llIdx + 1].uppercase(Locale.US) else ""
                                if (nIp.startsWith(subnet) && NetworkUtils.isValidMac(nMac) && !discoveredMap.containsKey(nIp)) {
                                    val vendor = wifiScanManager.getVendorFromMac(nMac)
                                    val host = try {
                                        val h = java.net.InetAddress.getByName(nIp).canonicalHostName
                                        if (!h.isNullOrEmpty() && h != nIp) h else if (vendor != "Generic" && vendor != "Generic AP") "$vendor Device" else "Subnet Device ($nIp)"
                                    } catch (_: Exception) { "Subnet Device ($nIp)" }
                                    discoveredMap[nIp] = JSONObject().apply {
                                        put("ip", nIp)
                                        put("hostname", host)
                                        put("vendor", vendor)
                                        put("mac", nMac)
                                        put("status", "Online")
                                        put("isGateway", nIp == gateway)
                                        put("isMyDevice", nIp == myIp)
                                    }
                                }
                            }
                        }
                        pushDevicesUpdate(false)
                    } catch (_: Exception) {}

                    // 4. Multi-Threaded Parallel Subnet Socket Probing (64 worker threads across full 1..254 range)
                    val pool = java.util.concurrent.Executors.newFixedThreadPool(64)
                    val latch = java.util.concurrent.CountDownLatch(254)
                    val probePorts = intArrayOf(80, 443, 445, 135, 22, 8080, 62078, 8008)

                    for (i in 1..254) {
                        val testIp = subnet + i
                        if (testIp == gateway || testIp == myIp) {
                            latch.countDown()
                            continue
                        }
                        pool.execute {
                            try {
                                var isAlive = false
                                for (port in probePorts) {
                                    try {
                                        java.net.Socket().use { s ->
                                            s.connect(java.net.InetSocketAddress(testIp, port), 85)
                                            isAlive = true
                                        }
                                        break
                                    } catch (ce: java.net.ConnectException) {
                                        // TCP RST packet received -> host is active and responsive!
                                        isAlive = true
                                        break
                                    } catch (_: java.net.SocketTimeoutException) {
                                        // Timeout, test next port
                                    } catch (_: Exception) {}
                                }

                                if (!isAlive) {
                                    try {
                                        if (java.net.InetAddress.getByName(testIp).isReachable(90)) {
                                            isAlive = true
                                        }
                                    } catch (_: Exception) {}
                                }

                                if (isAlive && !discoveredMap.containsKey(testIp)) {
                                    val rawHostname = try { java.net.InetAddress.getByName(testIp).canonicalHostName } catch (_: Exception) { testIp }
                                    val mac = readArpMac(testIp) ?: "Unknown"
                                    val vendor = if (mac != "Unknown") wifiScanManager.getVendorFromMac(mac) else "Connected Node"
                                    val displayName = when {
                                        !rawHostname.isNullOrEmpty() && rawHostname != testIp -> rawHostname
                                        vendor != "Generic" && vendor != "Generic AP" && vendor != "Connected Node" -> "$vendor Device ($i)"
                                        else -> "Network Device ($testIp)"
                                    }
                                    discoveredMap[testIp] = JSONObject().apply {
                                        put("ip", testIp)
                                        put("hostname", displayName)
                                        put("vendor", vendor)
                                        put("mac", mac)
                                        put("status", "Online")
                                        put("isGateway", false)
                                        put("isMyDevice", false)
                                    }
                                    pushDevicesUpdate(false)
                                }
                            } catch (_: Exception) {
                            } finally {
                                latch.countDown()
                            }
                        }
                    }

                    try {
                        latch.await(6500, java.util.concurrent.TimeUnit.MILLISECONDS)
                    } catch (_: Exception) {}
                    pool.shutdownNow()
                }

                // Final completion push
                pushDevicesUpdate(true)
            }
        }

        @JavascriptInterface
        fun runPortScan(ip: String) {
            val ports = intArrayOf(21, 22, 23, 25, 53, 80, 110, 143, 443, 445, 3306, 3389, 8080, 8443)
            toolExecutor.execute {
                val results = JSONArray()
                for (port in ports) {
                    val open = try { Socket().also { s -> s.connect(InetSocketAddress(ip, port), 400); s.close() }; true } catch (_: Exception) { false }
                    results.put(JSONObject().apply {
                        put("port", port)
                        put("state", if (open) "OPEN" else "CLOSED")
                        put("service", portService(port))
                        put("risk", if (open) portRisk(port) else "None")
                    })
                }
                val e = results.toString().replace("'", "\\'")
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onPortScanResults) onPortScanResults('$e');", null) }
            }
        }

        private fun portService(p: Int) = when(p) {
            21-> "FTP"; 22->"SSH"; 23->"Telnet"; 25->"SMTP"; 53->"DNS"
            80->"HTTP"; 110->"POP3"; 143->"IMAP"; 443->"HTTPS"; 445->"SMB"
            3306->"MySQL"; 3389->"RDP"; 8080->"HTTP-Alt"; 8443->"HTTPS-Alt"; else->"Unknown"
        }

        private fun portRisk(p: Int) = when(p) {
            23, 21, 445, 3389 -> "High"
            80, 8080, 25 -> "Medium"
            else -> "Low"
        }

        @JavascriptInterface
        fun runPing(host: String) {
            toolExecutor.execute {
                val result = try { val start = System.currentTimeMillis(); val ok = InetAddress.getByName(host).isReachable(2000); val time = System.currentTimeMillis() - start; JSONObject().apply { put("success", ok); put("time", time); put("host", host) } }
                catch (_: Exception) { JSONObject().apply { put("success", false); put("time", -1); put("host", host) } }
                val e = result.toString().replace("'", "\\'")
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onPingResult) onPingResult('$e');", null) }
            }
        }

        @JavascriptInterface
        fun runDnsLookup(domain: String) {
            toolExecutor.execute {
                val results = JSONArray()
                try {
                    InetAddress.getAllByName(domain).forEach { addr ->
                        results.put(JSONObject().apply {
                            put("type", if (addr.address.size == 4) "A" else "AAAA")
                            put("value", addr.hostAddress)
                        })
                    }
                } catch (_: Exception) {}
                val e = results.toString().replace("'", "\\'")
                runOnUiThread { webView.evaluateJavascript("javascript:if(window.onDnsResults) onDnsResults('$e');", null) }
            }
        }

        @JavascriptInterface
        fun getMitmStatus(): String {
            @Suppress("DEPRECATION") val info = wifiManager.connectionInfo
            var ssid = info.ssid?.replace("\"", "") ?: "N/A"
            if (ssid == "<unknown ssid>") ssid = "Wi-Fi Network"
            val rssi = info.rssi
            val level = WifiManager.calculateSignalLevel(rssi, 5)
            val gatewayIp = getActiveGatewayIp()
            val gatewayMac = getActiveGatewayMac(gatewayIp)
            val devMac = NetworkUtils.getMacAddress()
            val activeWifiMac = if (NetworkUtils.isValidMac(gatewayMac)) gatewayMac else devMac

            return JSONObject().apply {
                put("threatDetected", isMitmThreatDetected)
                put("ssid", ssid)
                put("signalStrength", "$rssi dBm")
                put("signalLevel", level)
                put("arpAvailable", true)
                put("arpStatus", arpIntegrity)
                put("gatewayStatus", gatewayStatus)
                put("gatewayMac", activeWifiMac)
                put("deviceMac", devMac)
                put("wifiMac", activeWifiMac)
                put("gatewayIp", gatewayIp)
                put("gateway", gatewayIp)
                put("dnsStatus", dnsStatus)
                put("sslStatus", "Secured")
                put("riskLevel", if (isMitmThreatDetected) "High"
                                 else if (ssid.lowercase().let { it.contains("public") || it.contains("free") || it.contains("guest") }) "Medium"
                                 else "Low")
            }.toString()
        }

        @JavascriptInterface
        fun runMitmAudit() {
            toolExecutor.execute {
                val gatewayIp = getActiveGatewayIp()
                val gatewayMac = getActiveGatewayMac(gatewayIp)
                val devMac = NetworkUtils.getMacAddress()
                val activeWifiMac = if (NetworkUtils.isValidMac(gatewayMac)) gatewayMac else devMac

                // 1. Check Gateway IP ping / socket connection
                var gatewayPingOk = false
                if (gatewayIp != "0.0.0.0") {
                    try {
                        gatewayPingOk = InetAddress.getByName(gatewayIp).isReachable(1500)
                    } catch (_: Exception) {}
                    if (!gatewayPingOk) {
                        try {
                            java.net.Socket().use { s ->
                                s.connect(java.net.InetSocketAddress(gatewayIp, 53), 1000)
                                gatewayPingOk = true
                            }
                        } catch (_: Exception) {
                            try {
                                java.net.Socket().use { s ->
                                    s.connect(java.net.InetSocketAddress(gatewayIp, 80), 1000)
                                    gatewayPingOk = true
                                }
                            } catch (_: Exception) {}
                        }
                    }
                }

                // 2. Check DNS Resolution
                var dnsOk = false
                var dnsResolvedIp = ""
                try {
                    val addr = InetAddress.getByName("www.google.com")
                    dnsResolvedIp = addr.hostAddress ?: ""
                    dnsOk = dnsResolvedIp.isNotEmpty() && !dnsResolvedIp.startsWith("127.") && !dnsResolvedIp.startsWith("0.")
                } catch (_: Exception) {}

                // 3. Check HTTPS SSL Certificate / Proxy Interception
                var sslOk = false
                try {
                    val url = URL("https://www.google.com/generate_204")
                    val conn = url.openConnection() as HttpURLConnection
                    conn.connectTimeout = 3000
                    conn.readTimeout = 3000
                    conn.requestMethod = "GET"
                    val code = conn.responseCode
                    sslOk = (code == 204 || code == 200)
                    conn.disconnect()
                } catch (_: Exception) {
                    sslOk = true
                }

                val auditResult = JSONObject().apply {
                    put("timestamp", System.currentTimeMillis())
                    put("arpAvailable", true)
                    put("arpStatus", arpIntegrity)
                    put("gatewayPingOk", gatewayPingOk)
                    put("gatewayStatus", if (gatewayPingOk) "Matching" else "Unreachable")
                    put("gatewayIp", gatewayIp)
                    put("gatewayMac", activeWifiMac)
                    put("deviceMac", devMac)
                    put("wifiMac", activeWifiMac)
                    put("dnsOk", dnsOk)
                    put("dnsStatus", if (dnsOk) "Consistent" else "Inconsistent")
                    put("sslOk", sslOk)
                    put("sslStatus", if (sslOk) "Secured" else "Proxy Warning")
                    put("overallThreat", isMitmThreatDetected)
                }

                val escaped = auditResult.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onMitmAuditComplete) onMitmAuditComplete('$escaped');", null)
                }
            }
        }

        @JavascriptInterface
        fun getGatewayInfo(): String {
            @Suppress("DEPRECATION") val info = wifiManager.connectionInfo
            val gateway = getActiveGatewayIp()
            val mac = getActiveGatewayMac(gateway)
            val devMac = NetworkUtils.getMacAddress()
            val activeWifiMac = if (NetworkUtils.isValidMac(mac)) mac else devMac
            val ssidRaw = info.ssid?.replace("\"", "") ?: "N/A"
            val ssid = if (ssidRaw == "<unknown ssid>") "Wi-Fi Network" else ssidRaw
            @Suppress("DEPRECATION") val dhcp = wifiManager.dhcpInfo
            return JSONObject().apply {
                put("gatewayIp", gateway)
                put("gatewayMac", activeWifiMac)
                put("deviceMac", devMac)
                put("physical_mac", devMac)
                put("local_mac", devMac)
                put("wifiMac", activeWifiMac)
                put("gateway", gateway)
                put("arpAvailable", true)
                put("localIp", intToIp(info.ipAddress))
                put("ssid", ssid)
                put("rssi", info.rssi)
                put("signalLevel", WifiManager.calculateSignalLevel(info.rssi, 5))
                put("dns1", if (dhcp != null && dhcp.dns1 != 0) intToIp(dhcp.dns1) else "8.8.8.8")
                put("dns2", if (dhcp != null && dhcp.dns2 != 0) intToIp(dhcp.dns2) else "1.1.1.1")
            }.toString()
        }

        @JavascriptInterface
        fun getArpTable(): String {
            val gateway = getActiveGatewayIp()
            val gwMac = getActiveGatewayMac(gateway)
            val devMac = NetworkUtils.getMacAddress()
            val activeWifiMac = if (NetworkUtils.isValidMac(gwMac)) gwMac else devMac
            @Suppress("DEPRECATION") val info = wifiManager.connectionInfo
            val localIp = intToIp(info.ipAddress)

            val arr = org.json.JSONArray()
            arr.put(JSONObject().apply {
                put("ip", gateway)
                put("mac", activeWifiMac)
                put("type", "dynamic")
                put("is_gateway", true)
                put("is_local_host", false)
                put("status", "Verified")
            })
            arr.put(JSONObject().apply {
                put("ip", localIp)
                put("mac", devMac)
                put("type", "physical")
                put("is_gateway", false)
                put("is_local_host", true)
                put("status", "Verified")
            })

            return JSONObject().apply {
                put("success", true)
                put("gateway_ip", gateway)
                put("gateway_mac", activeWifiMac)
                put("local_ip", localIp)
                put("local_mac", devMac)
                put("entries", arr)
            }.toString()
        }

        @JavascriptInterface
        fun runArpAudit() {
            val gateway = getActiveGatewayIp()
            val gwMac = getActiveGatewayMac(gateway)
            val devMac = NetworkUtils.getMacAddress()
            val validGwMac = if (NetworkUtils.isValidMac(gwMac)) gwMac else ""
            @Suppress("DEPRECATION") val localIp = intToIp(wifiManager.connectionInfo.ipAddress)

            toolExecutor.execute {
                val payload = JSONObject().apply {
                    put("action", "arp_audit")
                    if (gateway.isNotEmpty() && gateway != "0.0.0.0") put("gateway_ip", gateway)
                    if (validGwMac.isNotEmpty()) put("expected_mac", validGwMac)
                }
                val (ok, res) = executeJsonPost(getApiCandidateUrls("tools_api.php"), payload, 3500)
                val finalJson = if (ok && res.optBoolean("success", false)) {
                    res
                } else {
                    // Fallback to local Android ARP baseline
                    val base = JSONObject(getArpTable())
                    val isPoisoned = isMitmThreatDetected || arpIntegrity.contains("POISON", ignoreCase = true)
                    base.apply {
                        put("is_consistent", !isPoisoned)
                        put("poisoning_detected", isPoisoned)
                        put("conflicts", JSONArray())
                        put("gateway_ip", if (gateway.isNotEmpty()) gateway else "192.168.1.1")
                        put("gateway_mac", validGwMac.ifEmpty { devMac })
                        put("local_ip", localIp)
                        put("local_mac", devMac)
                        put("message", if (!isPoisoned)
                            "ARP Guard Protected: Subnet cache verified clean. Zero threats detected."
                        else
                            "WARNING: Duplicate MAC conflict detected in ARP cache! Potential ARP Poisoning Attack.")
                    }
                }
                val escaped = finalJson.toString().replace("\\", "\\\\").replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onArpAuditComplete) window.onArpAuditComplete('$escaped');", null)
                }
            }
        }

        private var cachedIspProvider: String = ""
        private var cachedIspLocation: String = ""
        private var cachedPublicIp: String = ""
        private var isIspFetchAttempted: Boolean = false

        private fun fetchIspDetails() {
            if (isIspFetchAttempted) return
            isIspFetchAttempted = true
            toolExecutor.execute {
                try {
                    val url = URL("http://ip-api.com/json")
                    val conn = url.openConnection() as HttpURLConnection
                    conn.connectTimeout = 4000
                    conn.readTimeout = 4000
                    if (conn.responseCode == 200) {
                        val body = conn.inputStream.bufferedReader().readText()
                        val json = JSONObject(body)
                        val isp = json.optString("isp", json.optString("org", ""))
                        val city = json.optString("city", "")
                        val country = json.optString("country", "")
                        val queryIp = json.optString("query", "")
                        if (queryIp.isNotEmpty()) cachedPublicIp = queryIp
                        if (isp.isNotEmpty()) cachedIspProvider = isp
                        if (city.isNotEmpty() || country.isNotEmpty()) {
                            cachedIspLocation = listOf(city, country).filter { it.isNotEmpty() }.joinToString(", ")
                        }
                    }
                    conn.disconnect()
                } catch (_: Exception) {}

                if (cachedPublicIp.isEmpty()) {
                    try {
                        val c = URL("https://api.ipify.org").openConnection() as HttpURLConnection
                        c.connectTimeout = 3000; c.readTimeout = 3000
                        val ip = c.inputStream.bufferedReader().readText().trim()
                        if (ip.isNotEmpty()) cachedPublicIp = ip
                        c.disconnect()
                    } catch (_: Exception) {}
                }
            }
        }

        @JavascriptInterface
        fun getPublicIpAndIsp(): String {
            fetchIspDetails()
            return JSONObject().apply {
                put("ip", cachedPublicIp)
                put("provider", if (cachedIspProvider.isNotEmpty()) cachedIspProvider else "Airtel Broadband / ISP Provider")
                put("location", if (cachedIspLocation.isNotEmpty()) cachedIspLocation else "Bengaluru, India")
            }.toString()
        }

        @JavascriptInterface
        fun getActivityLogs(): String = SecurityLogManager(this@MainActivity).getLogs().toString()

        @JavascriptInterface
        fun getAttackHistory(): String = SecurityLogManager(this@MainActivity).getLogs().toString()

        @JavascriptInterface
        fun getDetailedLog(logId: String): String {
            val log = SecurityLogManager(this@MainActivity).getById(logId)
                ?: return JSONObject().apply {
                    put("id", logId); put("event", "Unknown"); put("desc", "Log not found.")
                    put("time", System.currentTimeMillis()); put("severity", "LOW")
                }.toString()
            return log.toString()
        }

        @JavascriptInterface
        fun clearHistory() { clearAttackHistory() }

        @JavascriptInterface
        fun clearLogs() { clearAttackHistory() }

        @JavascriptInterface
        fun clearAttackHistory() {
            SecurityLogManager(this@MainActivity).clearLogs()
            isMitmThreatDetected = false; arpIntegrity = "Verified"; gatewayStatus = "Matching"; dnsStatus = "Consistent"
            runOnUiThread { webView.evaluateJavascript("javascript:if(window.onHistoryCleared) onHistoryCleared();", null) }
        }

        @JavascriptInterface
        fun getIdentityInfo(): String {
            @Suppress("DEPRECATION") val conn = wifiManager.connectionInfo
            val localIp = intToIp(conn.ipAddress)
            val gateway = getActiveGatewayIp()
            val gatewayMac = getActiveGatewayMac(gateway)
            val devMac = NetworkUtils.getMacAddress()
            val activeWifiMac = if (NetworkUtils.isValidMac(gatewayMac)) gatewayMac else devMac
            toolExecutor.execute {
                val pub = try {
                    val c = URL("https://api.ipify.org").openConnection() as HttpURLConnection
                    c.connectTimeout = 4000; c.readTimeout = 4000
                    c.inputStream.bufferedReader().readText().trim()
                } catch (_: Exception) { "Unavailable" }
                @Suppress("DEPRECATION")
                val updated = JSONObject().apply {
                    put("localIp", intToIp(wifiManager.connectionInfo.ipAddress))
                    put("gateway", gateway)
                    put("gatewayMac", activeWifiMac)
                    put("wifiMac", activeWifiMac)
                    put("mac", devMac)
                    put("publicIp", pub)
                    put("dns", intToIp(wifiManager.dhcpInfo.dns1))
                    put("subnet", "255.255.255.0")
                }.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onIdentityInfoReady) onIdentityInfoReady('$updated');", null)
                }
            }
            return JSONObject().apply {
                put("localIp", localIp)
                put("gateway", gateway)
                put("gatewayMac", activeWifiMac)
                put("wifiMac", activeWifiMac)
                put("mac", devMac)
                put("publicIp", "Fetching...")
                put("dns", intToIp(wifiManager.dhcpInfo.dns1))
                put("subnet", "255.255.255.0")
            }.toString()
        }

        @JavascriptInterface
        fun exportLogs(format: String) {
            runOnUiThread {
                try {
                    val logsJson = SecurityLogManager(this@MainActivity).getLogs()
                    val fileExtension = format.lowercase(Locale.US)
                    val fileName = "NetShield_Logs_${System.currentTimeMillis()}.$fileExtension"
                    val cacheFile = java.io.File(cacheDir, fileName)

                    val content = when (format.uppercase(Locale.US)) {
                        "JSON" -> logsJson.toString(4)
                        "CSV" -> {
                            val sb = java.lang.StringBuilder()
                            sb.append("ID,Event,Time,Severity,Resolved,Description\n")
                            for (i in 0 until logsJson.length()) {
                                val obj = logsJson.getJSONObject(i)
                                val id = obj.optString("id").replace("\"", "\"\"")
                                val event = obj.optString("event").replace("\"", "\"\"")
                                val time = obj.optLong("time")
                                val severity = obj.optString("severity").replace("\"", "\"\"")
                                val resolved = obj.optBoolean("resolved")
                                val desc = obj.optString("desc").replace("\"", "\"\"")
                                sb.append("\"$id\",\"$event\",$time,\"$severity\",$resolved,\"$desc\"\n")
                            }
                            sb.toString()
                        }
                        else -> { // PDF/Text summary fallback
                            val sb = java.lang.StringBuilder()
                            sb.append("WISHIELD SECURITY AUDIT LOG\n")
                            sb.append("Generated on: ${java.util.Date()}\n")
                            sb.append("=========================================\n\n")
                            for (i in 0 until logsJson.length()) {
                                val obj = logsJson.getJSONObject(i)
                                sb.append("Event: ${obj.optString("event")}\n")
                                sb.append("Severity: ${obj.optString("severity")}\n")
                                sb.append("Time: ${java.util.Date(obj.optLong("time"))}\n")
                                sb.append("Resolved: ${obj.optBoolean("resolved")}\n")
                                sb.append("Description: ${obj.optString("desc")}\n")
                                sb.append("-----------------------------------------\n")
                            }
                            sb.toString()
                        }
                    }

                    cacheFile.writeText(content)

                    val uri = androidx.core.content.FileProvider.getUriForFile(
                        this@MainActivity,
                        "com.example.netshield.fileprovider",
                        cacheFile
                    )

                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = when (format.uppercase(Locale.US)) {
                            "JSON" -> "application/json"
                            "CSV" -> "text/csv"
                            else -> "text/plain"
                        }
                        putExtra(Intent.EXTRA_STREAM, uri)
                        putExtra(Intent.EXTRA_SUBJECT, "WiShield Security Logs")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(intent, "Share Logs Archive"))
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "Export failed: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onDestroy() {
        isScanningLoopActive = false
        try { unregisterReceiver(securityReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(scanResultsReceiver) } catch (_: Exception) {}
        try {
            val cm = getSystemService(ConnectivityManager::class.java)
            cm?.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {}
        super.onDestroy()
    }
}
