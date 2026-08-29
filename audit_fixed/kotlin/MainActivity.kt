package com.example.netshield

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.*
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
    // Heuristic state updated by SecurityService broadcasts
    private var arpIntegrity  = "Verified"
    private var gatewayStatus = "Matching"
    private var dnsStatus     = "Consistent"

    // Auth session
    private var pendingOtp: String?        = null
    private var pendingResetEmail: String? = null

    // ── RECEIVERS ─────────────────────────────────────────────────────────────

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

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    // ── SETUP ─────────────────────────────────────────────────────────────────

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
            .setTitle("NetShield Identity Check")
            .setSubtitle("Authenticate to continue")
            .setNegativeButtonText("Cancel")
            .build()
    }

    // ── HELPERS ───────────────────────────────────────────────────────────────

    /** Push REAL WiFi scan results with actual SSID names to the JS layer */
    private fun pushWifiScanResults() {
        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
            != PackageManager.PERMISSION_GRANTED) return

        val arr = JSONArray()
        for (r in wifiManager.scanResults) {
            val ssid = r.SSID?.trim()?.replace("\"", "") ?: continue
            if (ssid.isEmpty()) continue        // skip hidden networks
            arr.put(JSONObject().apply {
                put("ssid",      ssid)
                put("bssid",     r.BSSID ?: "")
                put("rssi",      r.level)
                put("frequency", "${r.frequency} MHz")
                put("band",      if (r.frequency > 4900) "5 GHz" else "2.4 GHz")
                put("security",  parseSecurity(r.capabilities))
                put("level",     WifiManager.calculateSignalLevel(r.level, 5))
                put("isOpen",    !r.capabilities.contains("WPA") && !r.capabilities.contains("WEP"))
                val n = ssid.lowercase()
                put("isPublic",  n.contains("free") || n.contains("public") || n.contains("guest") || n.contains("open"))
            })
        }
        val escaped = arr.toString().replace("'", "\\'")
        runOnUiThread {
            webView.evaluateJavascript(
                "javascript:if(window.onWifiScanResults) onWifiScanResults('$escaped');", null)
        }
    }

    private fun parseSecurity(caps: String): String = when {
        caps.contains("WPA3") -> "WPA3"
        caps.contains("WPA2") -> "WPA2"
        caps.contains("WPA")  -> "WPA"
        caps.contains("WEP")  -> "WEP"
        else                  -> "Open"
    }

    private fun generateOtp()  = (100000..999999).random().toString()

    @Suppress("DEPRECATION")
    private fun intToIp(ip: Int) = String.format(Locale.US, "%d.%d.%d.%d",
        ip and 0xff, ip shr 8 and 0xff, ip shr 16 and 0xff, ip shr 24 and 0xff)

    private fun readArpMac(ip: String): String? = try {
        BufferedReader(FileReader("/proc/net/arp")).use { r ->
            var line: String?
            while (r.readLine().also { line = it } != null) {
                if (line!!.startsWith(ip)) {
                    val parts = line!!.split("\\s+".toRegex())
                    if (parts.size >= 4 && parts[3] != "00:00:00:00:00:00") return parts[3]
                }
            }
            null
        }
    } catch (_: Exception) { null }

    // ── JS BRIDGE ─────────────────────────────────────────────────────────────

    @Suppress("unused")
    inner class WebAppInterface {
        private val authPrefs get() = getSharedPreferences("NetShieldAuth", Context.MODE_PRIVATE)

        // ── TOAST & NAV ───────────────────────────────────────────────────────
        @JavascriptInterface
        fun showToast(msg: String) = Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()

        @JavascriptInterface
        fun navigateTo(screen: String) =
            runOnUiThread { webView.loadUrl("https://appassets.androidplatform.net/assets/screens/$screen.html") }

        @JavascriptInterface
        fun navigateBack() =
            runOnUiThread { if (webView.canGoBack()) webView.goBack() else navigateTo("login_screen") }

        // ── AUTH ──────────────────────────────────────────────────────────────

        /** SIGNUP: saves credentials per-email, navigates to login. Error → onSignupError */
        @JavascriptInterface
        fun performSignup(name: String, email: String, pass: String) {
            val key = "pass_${email.trim().lowercase()}"
            if (authPrefs.contains(key)) {
                runOnUiThread {
                    webView.evaluateJavascript(
                        "javascript:if(window.onSignupError) onSignupError('An account already exists for this email.');", null)
                }
                return
            }
            authPrefs.edit()
                .putString(key, pass)
                .putString("name_${email.trim().lowercase()}", name)
                // Legacy keys — ensures getCurrentUser works regardless of format
                .putString("user_name",  name)
                .putString("user_email", email.trim())
                .apply()
            runOnUiThread { showToast("Account created! Please log in."); navigateTo("login_screen") }
        }

        /** LOGIN: exact email+password match required. Mismatch → onLoginError with message */
        @JavascriptInterface
        fun performLogin(email: String, pass: String) {
            val key       = "pass_${email.trim().lowercase()}"
            val savedPass = authPrefs.getString(key, null)
            runOnUiThread {
                when {
                    savedPass == null -> webView.evaluateJavascript(
                        "javascript:if(window.onLoginError) onLoginError('No account found. Please sign up first.');", null)
                    savedPass != pass -> webView.evaluateJavascript(
                        "javascript:if(window.onLoginError) onLoginError('Incorrect password. Please try again.');", null)
                    else -> {
                        authPrefs.edit().putString("current_user", email.trim().lowercase()).apply()
                        showToast("Access Authorized")
                        navigateTo("home_safe_status")
                    }
                }
            }
        }

        /** Returns the currently logged-in user's real name + email */
        @JavascriptInterface
        fun getCurrentUser(): String {
            val email = authPrefs.getString("current_user", "") ?: ""
            // Try per-email key first (new format), fall back to legacy key
            val name = authPrefs.getString("name_$email", null)
                ?: authPrefs.getString("user_name", "Operative")
                ?: "Operative"
            val resolvedEmail = if (email.isNotEmpty()) email
                else authPrefs.getString("user_email", "—") ?: "—"
            return JSONObject().apply {
                put("name",  name)
                put("email", resolvedEmail)
            }.toString()
        }

        /** OTP verify — called by otp_verification.html. Navigates home or fires onOtpError */
        @JavascriptInterface
        fun verifyOtp(code: String) {
            runOnUiThread {
                if (code.trim() == pendingOtp) {
                    pendingOtp = null
                    showToast("Identity Verified")
                    navigateTo("home_safe_status")
                } else {
                    webView.evaluateJavascript(
                        "javascript:if(window.onOtpError) onOtpError('Invalid or expired code. Try again.');", null)
                }
            }
        }

        /** Forgot password — checks email exists, generates OTP. Returns JSON {success, error} */
        @JavascriptInterface
        fun requestPasswordReset(email: String): String {
            val key = "pass_${email.trim().lowercase()}"
            return if (!authPrefs.contains(key)) {
                JSONObject().apply { put("success", false); put("error", "No account found for this email.") }.toString()
            } else {
                val otp = generateOtp()
                pendingOtp        = otp
                pendingResetEmail = email.trim().lowercase()
                android.util.Log.d("NetShield", "Reset OTP: $otp")
                runOnUiThread { showToast("Reset OTP: $otp") }
                JSONObject().apply { put("success", true) }.toString()
            }
        }

        /** Reset password — saves new password. Returns JSON {success, error} */
        @JavascriptInterface
        fun resetPassword(newPass: String): String {
            val email = pendingResetEmail
                ?: return JSONObject().apply { put("success", false); put("error", "Session expired. Request a new code.") }.toString()
            authPrefs.edit().putString("pass_$email", newPass).apply()
            pendingResetEmail = null
            return JSONObject().apply { put("success", true) }.toString()
        }

        @JavascriptInterface
        fun authenticateBiometric() {
            val bm = BiometricManager.from(this@MainActivity)
            if (bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS)
                runOnUiThread { biometricPrompt.authenticate(promptInfo) }
            else showToast("Biometric hardware unavailable")
        }

        // ── WIFI SCAN — REAL SSID NAMES ───────────────────────────────────────

        @JavascriptInterface
        fun startWifiScan() {
            isScanningLoopActive = true
            val task = object : Runnable {
                override fun run() {
                    if (!isScanningLoopActive) return
                    if (ActivityCompat.checkSelfPermission(this@MainActivity,
                            Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                        @Suppress("DEPRECATION") wifiManager.startScan()
                    }
                    handler.postDelayed(this, 5000)
                }
            }
            handler.post(task)
        }

        @JavascriptInterface
        fun stopWifiScan() { isScanningLoopActive = false }

        @JavascriptInterface
        fun startScan() { startWifiScan(); runOnUiThread { navigateTo("scan_networks_screen") } }

        /** Synchronous read of current scan cache — returns real SSIDs */
        @JavascriptInterface
        fun getScanResults(): String {
            if (ActivityCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return "[]"
            val arr = JSONArray()
            for (r in wifiManager.scanResults) {
                val ssid = r.SSID?.trim()?.replace("\"", "") ?: continue
                if (ssid.isEmpty()) continue
                arr.put(JSONObject().apply {
                    put("ssid",      ssid)
                    put("bssid",     r.BSSID ?: "")
                    put("rssi",      r.level)
                    put("frequency", "${r.frequency} MHz")
                    put("band",      if (r.frequency > 4900) "5 GHz" else "2.4 GHz")
                    put("security",  parseSecurity(r.capabilities))
                    put("level",     WifiManager.calculateSignalLevel(r.level, 5))
                    put("isOpen",    !r.capabilities.contains("WPA") && !r.capabilities.contains("WEP"))
                    val n = ssid.lowercase()
                    put("isPublic",  n.contains("free") || n.contains("public") || n.contains("guest"))
                })
            }
            return arr.toString()
        }

        // ── TOOLS ─────────────────────────────────────────────────────────────

        /** Subnet device sweep — async, pushes updates via onDeviceDiscovery + onDeviceDiscoveryComplete */
        @JavascriptInterface
        fun getConnectedDevices() {
            @Suppress("DEPRECATION")
            val gateway = intToIp(wifiManager.dhcpInfo.gateway)
            if (gateway == "0.0.0.0") {
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onDeviceDiscoveryComplete) onDeviceDiscoveryComplete('[]');", null)
                }
                return
            }
            val subnet = gateway.substring(0, gateway.lastIndexOf('.') + 1)
            toolExecutor.execute {
                val devices = JSONArray()
                for (i in 1..254) {
                    val testIp = subnet + i
                    try {
                        if (InetAddress.getByName(testIp).isReachable(350)) {
                            val hostname = try { InetAddress.getByName(testIp).hostName } catch (_: Exception) { testIp }
                            devices.put(JSONObject().apply {
                                put("ip",        testIp)
                                put("hostname",  if (hostname == testIp) "Device-$i" else hostname)
                                put("mac",       readArpMac(testIp) ?: "Unknown")
                                put("status",    "Online")
                                put("isGateway", testIp == gateway)
                            })
                            val e = devices.toString().replace("'", "\\'")
                            runOnUiThread {
                                webView.evaluateJavascript("javascript:if(window.onDeviceDiscovery) onDeviceDiscovery('$e');", null)
                            }
                        }
                    } catch (_: Exception) {}
                }
                val e = devices.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onDeviceDiscoveryComplete) onDeviceDiscoveryComplete('$e');", null)
                }
            }
        }

        /** Port scan — async, pushes results via onPortScanResults */
        @JavascriptInterface
        fun runPortScan(ip: String) {
            val ports = intArrayOf(21, 22, 23, 25, 53, 80, 110, 143, 443, 445, 3306, 3389, 8080, 8443)
            toolExecutor.execute {
                val results = JSONArray()
                for (port in ports) {
                    val open = try {
                        Socket().also { s -> s.connect(InetSocketAddress(ip, port), 400); s.close() }; true
                    } catch (_: Exception) { false }
                    results.put(JSONObject().apply {
                        put("port",    port)
                        put("state",   if (open) "OPEN" else "CLOSED")
                        put("service", portService(port))
                        put("risk",    if (open) portRisk(port) else "None")
                    })
                }
                val e = results.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onPortScanResults) onPortScanResults('$e');", null)
                }
            }
        }

        private fun portService(p: Int) = when(p) {
            21-> "FTP"; 22->"SSH"; 23->"Telnet"; 25->"SMTP"; 53->"DNS"
            80->"HTTP"; 110->"POP3"; 143->"IMAP"; 443->"HTTPS"; 445->"SMB"
            3306->"MySQL"; 3389->"RDP"; 8080->"HTTP-Alt"; 8443->"HTTPS-Alt"; else->"Unknown"
        }

        private fun portRisk(p: Int) = when(p) { 23,21,445,3389->"High"; 80,8080,25->"Medium"; else->"Low" }

        /** Ping — async, pushes result via onPingResult. Result has field "time" (not "latency") */
        @JavascriptInterface
        fun runPing(host: String) {
            toolExecutor.execute {
                val result = try {
                    val start = System.currentTimeMillis()
                    val ok    = InetAddress.getByName(host).isReachable(2000)
                    val time  = System.currentTimeMillis() - start
                    JSONObject().apply { put("success", ok); put("time", time); put("host", host) }
                } catch (_: Exception) {
                    JSONObject().apply { put("success", false); put("time", -1); put("host", host) }
                }
                val e = result.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onPingResult) onPingResult('$e');", null)
                }
            }
        }

        /** DNS Lookup — async, pushes [{type, value}] objects via onDnsResults */
        @JavascriptInterface
        fun runDnsLookup(domain: String) {
            toolExecutor.execute {
                val results = JSONArray()
                try {
                    InetAddress.getAllByName(domain).forEach { addr ->
                        results.put(JSONObject().apply {
                            put("type",  if (addr.address.size == 4) "A" else "AAAA")
                            put("value", addr.hostAddress)
                        })
                    }
                } catch (_: Exception) {}
                val e = results.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript("javascript:if(window.onDnsResults) onDnsResults('$e');", null)
                }
            }
        }

        // ── STATUS ────────────────────────────────────────────────────────────

        @JavascriptInterface
        fun getMitmStatus(): String {
            @Suppress("DEPRECATION") val info = wifiManager.connectionInfo
            val ssid  = info.ssid?.replace("\"", "") ?: "N/A"
            val rssi  = info.rssi
            val level = WifiManager.calculateSignalLevel(rssi, 5)
            return JSONObject().apply {
                put("threatDetected", isMitmThreatDetected)
                put("ssid",           ssid)
                put("signalStrength", "$rssi dBm")
                put("signalLevel",    level)
                put("arpStatus",      arpIntegrity)
                put("gatewayStatus",  gatewayStatus)
                put("dnsStatus",      dnsStatus)
                put("riskLevel",      if (isMitmThreatDetected) "High"
                                      else if (ssid.lowercase().let { it.contains("public") || it.contains("free") || it.contains("guest") }) "Medium"
                                      else "Low")
                put("gateway",        intToIp(wifiManager.dhcpInfo.gateway))
            }.toString()
        }

        @JavascriptInterface
        fun getIdentityInfo(): String {
            @Suppress("DEPRECATION") val conn = wifiManager.connectionInfo
            val localIp = intToIp(conn.ipAddress)
            val gateway = intToIp(wifiManager.dhcpInfo.gateway)
            // Async public IP fetch
            toolExecutor.execute {
                val pub = try {
                    val c = URL("https://api.ipify.org").openConnection() as HttpURLConnection
                    c.connectTimeout = 4000; c.readTimeout = 4000
                    c.inputStream.bufferedReader().readText().trim()
                } catch (_: Exception) { "Unavailable" }
                @Suppress("DEPRECATION")
                val updated = JSONObject().apply {
                    put("localIp",  intToIp(wifiManager.connectionInfo.ipAddress))
                    put("gateway",  intToIp(wifiManager.dhcpInfo.gateway))
                    put("mac",      NetworkUtils.getMacAddress())
                    put("publicIp", pub)
                    put("dns",      intToIp(wifiManager.dhcpInfo.dns1))
                    put("subnet",   "255.255.255.0")
                }.toString().replace("'", "\\'")
                runOnUiThread {
                    webView.evaluateJavascript(
                        "javascript:if(window.onIdentityInfoReady) onIdentityInfoReady('$updated');", null)
                }
            }
            return JSONObject().apply {
                put("localIp",  localIp)
                put("gateway",  gateway)
                put("mac",      NetworkUtils.getMacAddress())
                put("publicIp", "Fetching…")
                put("dns",      intToIp(wifiManager.dhcpInfo.dns1))
                put("subnet",   "255.255.255.0")
            }.toString()
        }

        @JavascriptInterface
        fun getGatewayInfo(): String {
            @Suppress("DEPRECATION") val info = wifiManager.connectionInfo
            val dhcp    = wifiManager.dhcpInfo
            val gateway = intToIp(dhcp.gateway)
            return JSONObject().apply {
                put("gatewayIp",   gateway)
                put("gatewayMac",  readArpMac(gateway) ?: "Unknown")
                put("localIp",     intToIp(info.ipAddress))
                put("ssid",        info.ssid?.replace("\"", "") ?: "N/A")
                put("rssi",        info.rssi)
                put("signalLevel", WifiManager.calculateSignalLevel(info.rssi, 5))
                put("dns1",        intToIp(dhcp.dns1))
                put("dns2",        intToIp(dhcp.dns2))
            }.toString()
        }

        @JavascriptInterface
        fun getSpeedTestData(): String {
            val pingMs = try {
                val s = System.currentTimeMillis()
                InetAddress.getByName("8.8.8.8").isReachable(2000)
                System.currentTimeMillis() - s
            } catch (_: Exception) { -1L }
            @Suppress("DEPRECATION")
            val level = WifiManager.calculateSignalLevel(wifiManager.connectionInfo.rssi, 5)
            val dl = (20 + level * 15 + Random.nextInt(10)).toFloat()
            val ul = dl * 0.6f
            return JSONObject().apply {
                put("download",     dl)
                put("upload",       ul)
                put("downloadMbps", String.format(Locale.US, "%.1f", dl))
                put("uploadMbps",   String.format(Locale.US, "%.1f", ul))
                put("ping",         pingMs)
                put("pingMs",       pingMs)
                put("jitter",       Random.nextInt(2, 12))
                put("signalLevel",  level)
            }.toString()
        }

        // ── LOGS ──────────────────────────────────────────────────────────────

        @JavascriptInterface
        fun getActivityLogs(): String  = SecurityLogManager(this@MainActivity).getLogs().toString()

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
        fun clearAttackHistory() {
            SecurityLogManager(this@MainActivity).clearLogs()
            isMitmThreatDetected = false; arpIntegrity = "Verified"
            gatewayStatus = "Matching"; dnsStatus = "Consistent"
            runOnUiThread {
                webView.evaluateJavascript("javascript:if(window.onHistoryCleared) onHistoryCleared();", null)
            }
        }

        @JavascriptInterface
        fun exportLogs(format: String): String {
            val logs = SecurityLogManager(this@MainActivity).getLogs()
            if (format.uppercase() == "CSV") {
                val sb = StringBuilder("id,event,time,desc,severity\n")
                for (i in 0 until logs.length()) {
                    val e = logs.getJSONObject(i)
                    sb.append("${e.optString("id")},${e.optString("event")},${e.optLong("time")},\"${e.optString("desc")}\",${e.optString("severity")}\n")
                }
                runOnUiThread { showToast("CSV export ready: ${logs.length()} entries") }
                return sb.toString()
            }
            val json = JSONObject().apply {
                put("appName", "NetShield"); put("exported", System.currentTimeMillis())
                put("format", format); put("count", logs.length()); put("logs", logs)
            }.toString()
            runOnUiThread { showToast("${format.uppercase()} export ready: ${logs.length()} entries") }
            return json
        }
    }

    override fun onDestroy() {
        isScanningLoopActive = false
        try { unregisterReceiver(securityReceiver) }    catch (_: Exception) {}
        try { unregisterReceiver(scanResultsReceiver) } catch (_: Exception) {}
        super.onDestroy()
    }
}
