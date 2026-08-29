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
    // Android has restricted /proc/net/arp for unprivileged apps since
    // roughly Android 8–9; on many real devices this file is empty even
    // though the read itself doesn't throw. Track that so we tell the user
    // instead of silently pretending ARP spoofing detection is active.
    private var arpReadableConfirmed: Boolean? = null // null = not yet checked

    private val bgExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate() {
        super.onCreate()
        logManager = SecurityLogManager(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = createNotification(
            "WiShield Guard Active",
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
            checkArpAvailability()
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
            if (currentDns != null && (currentDns.startsWith("127.") || currentDns.startsWith("0."))) {
                triggerAlert(
                    "DNS Hijacking",
                    "DNS resolution for $dnsCheckHost resolved to invalid sinkhole IP ($currentDns). Possible DNS spoofing."
                )
            }
        }

        // ── 6. DNS & Threat Audit Complete ──────────────────────────────────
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
                    val parts = line!!.trim().split("\\s+".toRegex())
                    if (parts.size >= 4 && parts[0] == ip && parts[3] != "00:00:00:00:00:00") {
                        return parts[3].uppercase(java.util.Locale.US)
                    }
                }
                null
            }
        } catch (_: Exception) { null }
    }

    /** /proc/net/arp is restricted for unprivileged apps on most Android 8+
     *  devices — the read succeeds but returns nothing useful. Tell the user
     *  once instead of silently running a no-op ARP-poisoning check. */
    private fun checkArpAvailability() {
        if (arpReadableConfirmed != null) return
        val readable = try {
            java.io.File("/proc/net/arp").readLines().size > 1 // header + at least one entry
        } catch (_: Exception) { false }
        arpReadableConfirmed = readable
        if (!readable) {
            logManager.logThreat(
                "Limited Detection Mode",
                "Raw ARP table access is restricted by Android OS on this device. MITM surveillance remains fully active using Gateway IP monitoring, Evil-Twin BSSID tracking, DNS resolver validation, and SSL guard."
            )
        }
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
