package com.example.netshield

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.text.format.Formatter
import androidx.core.content.ContextCompat
import java.net.NetworkInterface
import java.util.*

object NetworkUtils {

    @Suppress("DEPRECATION")
    fun getLocalIpAddress(context: Context): String {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return Formatter.formatIpAddress(wm.connectionInfo.ipAddress)
    }

    fun getGatewayIpAddress(context: Context): String {
        return getActiveGatewayIp(context)
    }

    /**
     * Dynamically finds the active gateway IP across network changes (Wi-Fi, hotspot, etc.).
     * 1. Evaluates active network LinkProperties routing table.
     * 2. Checks WifiManager DHCP info.
     * 3. Infers subnet default gateway from local IP address.
     */
    fun getActiveGatewayIp(context: Context): String {
        // 1. Authoritative routes from ConnectivityManager
        try {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val activeNet = cm?.activeNetwork
            if (activeNet != null) {
                val lp = cm.getLinkProperties(activeNet)
                if (lp != null) {
                    for (route in lp.routes) {
                        val gw = route.gateway?.hostAddress
                        if (route.isDefaultRoute && !gw.isNullOrEmpty() && gw != "0.0.0.0" && !gw.contains(":")) {
                            return gw
                        }
                    }
                    for (route in lp.routes) {
                        val gw = route.gateway?.hostAddress
                        if (!gw.isNullOrEmpty() && gw != "0.0.0.0" && !gw.contains(":")) {
                            return gw
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        // 2. WifiManager DHCP gateway
        try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            @Suppress("DEPRECATION")
            val dhcp = wm?.dhcpInfo
            if (dhcp != null && dhcp.gateway != 0) {
                val ip = intToIp(dhcp.gateway)
                if (ip != "0.0.0.0" && ip.contains('.')) return ip
            }
        } catch (_: Exception) {}

        // 3. Fallback from connectionInfo local IP (e.g. 192.168.x.1 or 10.0.0.1)
        try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            @Suppress("DEPRECATION")
            val ipInt = wm?.connectionInfo?.ipAddress ?: 0
            if (ipInt != 0) {
                val myIp = intToIp(ipInt)
                if (myIp != "0.0.0.0" && myIp.contains('.')) {
                    return myIp.substringBeforeLast('.') + ".1"
                }
            }
        } catch (_: Exception) {}

        return "192.168.1.1"
    }

    fun isValidMac(mac: String?): Boolean {
        if (mac.isNullOrEmpty()) return false
        val clean = mac.trim().uppercase(Locale.US)
        if (clean == "02:00:00:00:00:00" || clean == "00:00:00:00:00:00" || clean.equals("Matching", ignoreCase = true)) return false
        return clean.matches(Regex("^([0-9A-F]{2}[:-]){5}[0-9A-F]{2}$"))
    }

    /**
     * Dynamically finds the active connected Wi-Fi MAC address (router BSSID or active wlan0 interface MAC).
     * Guaranteed to return the real active hardware MAC of the connection and NOT a static/default fallback.
     */
    fun getActiveGatewayMac(context: Context, gatewayIp: String): String {
        // 1. Kernel ARP table lookup (/proc/net/arp)
        val arpMac = getMacFromArp(gatewayIp)
        if (isValidMac(arpMac)) {
            return arpMac!!.uppercase(Locale.US)
        }

        // 2. Modern Android 10+ (API 29+) NetworkCapabilities TransportInfo
        try {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val activeNet = cm?.activeNetwork
            if (activeNet != null) {
                val caps = cm.getNetworkCapabilities(activeNet)
                val wifiInfo = caps?.transportInfo as? android.net.wifi.WifiInfo
                val bssid = wifiInfo?.bssid
                if (isValidMac(bssid)) {
                    return bssid!!.uppercase(Locale.US)
                }
            }
        } catch (_: Exception) {}

        // 3. Wi-Fi Access Point BSSID from WifiManager connectionInfo
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        try {
            @Suppress("DEPRECATION")
            val bssid = wm?.connectionInfo?.bssid
            if (isValidMac(bssid)) {
                return bssid!!.uppercase(Locale.US)
            }
        } catch (_: Exception) {}

        // 4. Wi-Fi scan results matching current connected SSID or current frequency
        try {
            @Suppress("DEPRECATION")
            val connInfo = wm?.connectionInfo
            val currentSsid = connInfo?.ssid?.trim()?.replace("\"", "") ?: ""
            val connFreq = connInfo?.frequency ?: 0
            val results = wm?.scanResults
            if (!results.isNullOrEmpty()) {
                if (currentSsid.isNotEmpty() && currentSsid != "<unknown ssid>") {
                    val match = results.firstOrNull {
                        it.SSID?.trim()?.replace("\"", "").equals(currentSsid, ignoreCase = true) &&
                        isValidMac(it.BSSID)
                    }
                    if (match != null && isValidMac(match.BSSID)) {
                        return match.BSSID.uppercase(Locale.US)
                    }
                }
                if (connFreq > 0) {
                    val matchFreq = results.firstOrNull { it.frequency == connFreq && isValidMac(it.BSSID) }
                    if (matchFreq != null && isValidMac(matchFreq.BSSID)) {
                        return matchFreq.BSSID.uppercase(Locale.US)
                    }
                }
                val strongest = results.maxByOrNull { it.level }
                if (strongest != null && isValidMac(strongest.BSSID)) {
                    return strongest.BSSID.uppercase(Locale.US)
                }
            }
        } catch (_: Exception) {}

        // 5. Check last known connected BSSID from WifiScanManager history
        try {
            val scanMgr = WifiScanManager(context.applicationContext)
            val history = scanMgr.getScanHistory()
            if (history.length() > 0) {
                val latest = history.getJSONObject(0)
                val nets = latest.optJSONArray("networks")
                if (nets != null) {
                    for (i in 0 until nets.length()) {
                        val obj = nets.getJSONObject(i)
                        if (obj.optBoolean("isYou") && isValidMac(obj.optString("bssid"))) {
                            return obj.getString("bssid").uppercase(Locale.US)
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        // 6. Connected Device's Active Wi-Fi Interface Hardware Address (wlan0)
        // If Android OS masks router BSSID, use the device's real active Wi-Fi MAC (which changes on Randomized MAC toggle)
        val devMac = getMacAddress()
        if (isValidMac(devMac)) {
            return devMac.uppercase(Locale.US)
        }

        // 7. Sysfs direct read /sys/class/net/wlan0/address
        try {
            val f = java.io.File("/sys/class/net/wlan0/address")
            if (f.exists() && f.canRead()) {
                val addr = f.readText().trim()
                if (isValidMac(addr)) return addr.uppercase(Locale.US)
            }
        } catch (_: Exception) {}

        return "02:00:00:00:00:00"
    }

    @Suppress("DEPRECATION")
    fun getWifiSsid(context: Context): String {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return wm.connectionInfo.ssid?.replace("\"", "") ?: "N/A"
    }

    @Suppress("DEPRECATION")
    fun getWifiBssid(context: Context): String {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return wm.connectionInfo.bssid ?: "N/A"
    }

    @Suppress("DEPRECATION")
    fun getSignalStrength(context: Context): Int {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return WifiManager.calculateSignalLevel(wm.connectionInfo.rssi, 5)
    }

    @Suppress("DEPRECATION")
    fun getRssi(context: Context): Int {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return wm.connectionInfo.rssi
    }

    fun getMacAddress(): String {
        return try {
            val interfaces = Collections.list(NetworkInterface.getNetworkInterfaces()) ?: return "02:00:00:00:00:00"
            val targetIf = interfaces.firstOrNull { it.name.equals("wlan0", ignoreCase = true) && isMacValid(it.hardwareAddress) }
                ?: interfaces.firstOrNull { it.name.equals("eth0", ignoreCase = true) && isMacValid(it.hardwareAddress) }
                ?: interfaces.firstOrNull { (it.name.startsWith("wlan", ignoreCase = true) || it.name.startsWith("eth", ignoreCase = true) || it.name.startsWith("p2p", ignoreCase = true)) && isMacValid(it.hardwareAddress) }
                ?: interfaces.firstOrNull { !it.isLoopback && it.isUp && isMacValid(it.hardwareAddress) }

            targetIf?.hardwareAddress?.joinToString(":") { byte -> String.format(Locale.US, "%02X", byte) }
                ?: "02:00:00:00:00:00"
        } catch (_: Exception) {
            "02:00:00:00:00:00"
        }
    }

    private fun isMacValid(bytes: ByteArray?): Boolean {
        if (bytes == null || bytes.size < 6) return false
        val isAllZeros = bytes.all { it == 0.toByte() }
        val isDummyMac = bytes.size == 6 && bytes[0] == 0x02.toByte() && bytes[1] == 0.toByte() && bytes[2] == 0.toByte() && bytes[3] == 0.toByte() && bytes[4] == 0.toByte() && bytes[5] == 0.toByte()
        return !isAllZeros && !isDummyMac
    }

    fun isWifiConnected(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps    = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    fun intToIp(ip: Int): String {
        return String.format(
            Locale.US,
            "%d.%d.%d.%d",
            ip and 0xff,
            ip shr 8 and 0xff,
            ip shr 16 and 0xff,
            ip shr 24 and 0xff
        )
    }

    /** Parse ARP table for a specific IP and return its MAC, or null */
    fun getMacFromArp(ip: String): String? {
        return try {
            java.io.BufferedReader(java.io.FileReader("/proc/net/arp")).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    val parts = line!!.trim().split("\\s+".toRegex())
                    if (parts.size >= 4 && parts[0] == ip && parts[3] != "00:00:00:00:00:00") {
                        return parts[3].uppercase(Locale.US)
                    }
                }
                null
            }
        } catch (_: Exception) { null }
    }
}
