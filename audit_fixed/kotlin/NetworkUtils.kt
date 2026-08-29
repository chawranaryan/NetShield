package com.example.netshield

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.text.format.Formatter
import java.net.NetworkInterface
import java.util.*

object NetworkUtils {

    @Suppress("DEPRECATION")
    fun getLocalIpAddress(context: Context): String {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return Formatter.formatIpAddress(wm.connectionInfo.ipAddress)
    }

    @Suppress("DEPRECATION")
    fun getGatewayIpAddress(context: Context): String {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        return Formatter.formatIpAddress(wm.dhcpInfo.gateway)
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
            Collections.list(NetworkInterface.getNetworkInterfaces())
                .firstOrNull { it.name.equals("wlan0", ignoreCase = true) }
                ?.hardwareAddress
                ?.joinToString(":") { byte -> String.format("%02X", byte) }
                ?: "02:00:00:00:00:00"
        } catch (_: Exception) {
            "02:00:00:00:00:00"
        }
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
                    if (line!!.startsWith(ip)) {
                        val parts = line!!.split("\\s+".toRegex())
                        if (parts.size >= 4) return parts[3]
                    }
                }
                null
            }
        } catch (_: Exception) { null }
    }
}
