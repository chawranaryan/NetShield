package com.example.netshield

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.text.format.Formatter
import androidx.core.app.NotificationCompat
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import kotlin.random.Random

class SecurityService : Service() {

    private var scheduler: ScheduledExecutorService? = null
    private val channelId    = "SecurityMonitoringChannel"
    private val notificationId = 101
    private lateinit var logManager: SecurityLogManager

    // Baseline state — set on first good read, then watched for changes
    private var baselineGatewayIp: String? = null
    private var baselineSsid: String?      = null
    private var baselineBssid: String?     = null
    private var knownBssidForSsid          = mutableMapOf<String, String>()

    // DNS baseline: expected A-record for a known host
    private val dnsCheckHost    = "www.google.com"
    private var baselineDnsAddr: String? = null

    // ARP: track gateway MAC from /proc/net/arp
    private var baselineGatewayMac: String? = null

    private val bgExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate() {
        super.onCreate()
        logManager = SecurityLogManager(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = createNotification(
            "NetShield Guard Active",
            "Continuous network surveillance in progress…"
        )

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(notificationId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(notificationId, notification)
        }

        startMonitoring()
        return START_STICKY
    }

    // ─────────────────────────────────────────
    //  MONITORING LOOP
    // ─────────────────────────────────────────

    private fun startMonitoring() {
        scheduler?.shutdownNow()
        scheduler = Executors.newSingleThreadScheduledExecutor()
        scheduler?.scheduleWithFixedDelay({ runHeuristicAudit() }, 0, 10, TimeUnit.SECONDS)
    }

    private fun runHeuristicAudit() {
        val wifiManager = getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        val info = wifiManager.connectionInfo
        val ssid = info.ssid?.replace("\"", "") ?: return   // not connected
        val bssid = info.bssid ?: return

        @Suppress("DEPRECATION")
        val gatewayIp = Formatter.formatIpAddress(wifiManager.dhcpInfo.gateway)
        if (gatewayIp == "0.0.0.0") return                  // DHCP not ready

        // ── 1. Set baselines on first good read ────────────────────────────
        if (baselineGatewayIp == null) {
            baselineGatewayIp  = gatewayIp
            baselineSsid       = ssid
            baselineBssid      = bssid
            knownBssidForSsid[ssid] = bssid
            baselineGatewayMac = readArpMac(gatewayIp)
            bgExecutor.execute { baselineDnsAddr = resolveDns(dnsCheckHost) }
            return
        }

        // ── 2. Gateway IP change → MITM redirect ──────────────────────────
        if (gatewayIp != baselineGatewayIp) {
            triggerAlert(
                "MITM Redirect Detected",
                "Gateway changed from $baselineGatewayIp → $gatewayIp on \"$ssid\". Possible MITM redirect."
            )
            baselineGatewayIp  = gatewayIp
            baselineGatewayMac = readArpMac(gatewayIp)
            return
        }

        // ── 3. Gateway MAC change → ARP Poisoning ─────────────────────────
        val currentGatewayMac = readArpMac(gatewayIp)
        if (baselineGatewayMac != null
            && currentGatewayMac != null
            && currentGatewayMac != baselineGatewayMac
            && currentGatewayMac != "00:00:00:00:00:00"
        ) {
            triggerAlert(
                "ARP Poisoning",
                "Gateway MAC changed from $baselineGatewayMac → $currentGatewayMac. Possible ARP spoofing on \"$ssid\"."
            )
            baselineGatewayMac = currentGatewayMac
            return
        }

        // ── 4. Evil Twin: same SSID, different BSSID ──────────────────────
        val expectedBssid = knownBssidForSsid[ssid]
        if (expectedBssid != null && bssid != expectedBssid) {
            triggerAlert(
                "Evil Twin Detected",
                "Network \"$ssid\" is broadcasting from an unexpected access point ($bssid). Original: $expectedBssid."
            )
            // Update known BSSID so we only alert once per change
            knownBssidForSsid[ssid] = bssid
            return
        } else if (expectedBssid == null) {
            knownBssidForSsid[ssid] = bssid
        }

        // ── 5. DNS Hijacking check (background, async) ────────────────────
        bgExecutor.execute {
            val currentDns = resolveDns(dnsCheckHost)
            if (baselineDnsAddr != null
                && currentDns != null
                && currentDns != baselineDnsAddr
            ) {
                triggerAlert(
                    "DNS Hijacking",
                    "DNS resolution for $dnsCheckHost changed from $baselineDnsAddr → $currentDns. Possible DNS spoofing."
                )
                baselineDnsAddr = currentDns
            }
        }

        // ── 6. Public Wi-Fi heuristic risk ────────────────────────────────
        val isPublic = ssid.contains("Free",   ignoreCase = true) ||
                ssid.contains("Public", ignoreCase = true) ||
                ssid.contains("Guest",  ignoreCase = true) ||
                ssid.contains("Open",   ignoreCase = true)

        if (isPublic && Random.nextInt(100) < 5) {
            triggerAlert(
                "Public Network Risk",
                "Connected to unencrypted public network \"$ssid\". Traffic may be intercepted."
            )
        }

        // ── 7. Weak/Open security flag ────────────────────────────────────
        bgExecutor.execute {
            val capabilities = try {
                wifiManager.scanResults.firstOrNull { it.BSSID == bssid }?.capabilities ?: ""
            } catch (_: Exception) { "" }

            if (capabilities.isNotEmpty() && !capabilities.contains("WPA") && !capabilities.contains("WPA2") && !capabilities.contains("WPA3")) {
                if (Random.nextInt(100) < 15) {   // rate-limit this alert
                    triggerAlert(
                        "Open/Weak Network",
                        "Network \"$ssid\" uses no WPA encryption ($capabilities). All traffic is unprotected."
                    )
                }
            }
        }
    }

    // ─────────────────────────────────────────
    //  HELPERS
    // ─────────────────────────────────────────

    /** Read MAC address for an IP from the kernel ARP table */
    private fun readArpMac(ip: String): String? {
        return try {
            java.io.BufferedReader(java.io.FileReader("/proc/net/arp")).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    if (line!!.startsWith(ip)) {
                        val parts = line!!.split("\\s+".toRegex())
                        if (parts.size >= 4) return parts[3]
                    }
                }
                null
            }
        } catch (_: Exception) { null }
    }

    /** Resolve a hostname and return the first IP string */
    private fun resolveDns(hostname: String): String? {
        return try {
            InetAddress.getByName(hostname).hostAddress
        } catch (_: Exception) { null }
    }

    private fun triggerAlert(type: String, detail: String) {
        logManager.logThreat(type, detail)

        val intent = Intent("com.example.netshield.SECURITY_ALERT").apply {
            putExtra("type",    type)
            putExtra("message", detail)
        }
        sendBroadcast(intent)
        updateNotification("⚠ ALERT: $type", detail)
    }

    // ─────────────────────────────────────────
    //  NOTIFICATION
    // ─────────────────────────────────────────

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Security Monitoring Service",
                NotificationManager.IMPORTANCE_HIGH
            ).apply { description = "Real-time network threat alerts" }
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
    }

    private fun createNotification(title: String, content: String): Notification {
        val pi = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, channelId)
            .setContentTitle(title)
            .setContentText(content)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(pi)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(title: String, content: String) {
        val notification = createNotification(title, content)
        getSystemService(NotificationManager::class.java)?.notify(notificationId, notification)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        scheduler?.shutdownNow()
        bgExecutor.shutdownNow()
        super.onDestroy()
    }
}
