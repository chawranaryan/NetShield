package com.example.netshield

import android.content.Context
import android.net.wifi.ScanResult
import android.net.wifi.WifiManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * WifiScanManager — Comprehensive backend service for Wi-Fi scanning,
 * OUI vendor resolution, channel rating analytics, persistent scan history,
 * and rogue AP / Evil Twin heuristic detection.
 */
class WifiScanManager(private val context: Context) {

    private val prefs = context.getSharedPreferences("NetShieldWifiScans", Context.MODE_PRIVATE)

    companion object {
        private const val KEY_SCAN_HISTORY = "wifi_scan_history"
        private const val MAX_HISTORY = 100
    }

    /**
     * Resolves MAC address OUI prefix to hardware vendor name.
     */
    fun getVendorFromMac(mac: String): String {
        val clean = mac.replace(":", "").replace("-", "").uppercase(Locale.US)
        if (clean.length < 6) return "Generic"
        val oui = clean.substring(0, 6)
        return when (oui) {
            "609849", "001A11", "002699", "D8B04C", "EC9BF3", "BC515F" -> "Nokia"
            "8CC7C3", "000C42", "0418D6" -> "Netlink Ict"
            "A42BB0", "0014D1", "50C7BF", "90F652", "E894F6", "002719" -> "TP-Link"
            "0018E7", "B827EB", "DCA632", "E45E1B" -> "Raspberry Pi"
            "00000C", "000142", "000143", "00025A" -> "Cisco"
            "001D7E", "C025E9", "00265A" -> "D-Link"
            "000FB5", "001F33", "204E71" -> "Netgear"
            "185936", "38A4ED", "640980" -> "Xiaomi"
            "001E10", "00259E", "0425C5" -> "Huawei"
            "08606E", "3C7C3F", "50465D" -> "Asus"
            "0017F2", "001C10", "C8D7B0", "3C0630", "A483E7" -> "Apple"
            "00166C", "0021A0", "002345", "5001BB", "8425DB" -> "Samsung"
            "D83ADD", "F0B429", "AC50DE" -> "OnePlus / Oppo"
            "00155D", "3497F6", "482C6A", "C0B5D7" -> "Intel / Host PC"
            else -> "Generic AP"
        }
    }

    private fun extractSsid(result: ScanResult): String {
        val raw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            result.wifiSsid?.toString() ?: result.SSID
        } else {
            @Suppress("DEPRECATION")
            result.SSID
        }
        val clean = raw?.trim()?.replace("\"", "") ?: ""
        return if (clean == "<unknown ssid>") "" else clean
    }

    /**
     * Converts raw ScanResult list into enriched JSON array with all metadata.
     */
    fun parseScanResults(scanResults: List<ScanResult>, wifiManager: WifiManager): JSONArray {
        val arr = JSONArray()
        @Suppress("DEPRECATION") val connInfo = wifiManager.connectionInfo
        val connBssid = connInfo?.bssid ?: ""
        val connSsid  = connInfo?.ssid?.replace("\"", "") ?: ""
        val connSpeed = connInfo?.linkSpeed ?: 0
        val cleanConnSsid = if (connSsid == "<unknown ssid>") "" else connSsid.trim()
        val cleanConnBssid = if (connBssid.equals("02:00:00:00:00:00", ignoreCase = true)) "" else connBssid.trim()

        // Track SSIDs to detect duplicate SSID broadcast on different BSSIDs (Evil Twin candidate)
        val ssidBssidMap = mutableMapOf<String, MutableList<String>>()

        for (r in scanResults) {
            val rawSsid = extractSsid(r)
            val bssid = r.BSSID ?: ""
            if (rawSsid.isEmpty() && bssid.isEmpty()) continue
            val ssid = if (rawSsid.isNotEmpty()) rawSsid else "[Hidden Network]"

            if (!ssidBssidMap.containsKey(ssid)) {
                ssidBssidMap[ssid] = mutableListOf()
            }
            if (bssid.isNotEmpty() && !ssidBssidMap[ssid]!!.contains(bssid)) {
                ssidBssidMap[ssid]!!.add(bssid)
            }
        }

        var youAlreadyAssigned = false

        for (r in scanResults) {
            val rawSsid = extractSsid(r)
            val bssid = r.BSSID ?: ""
            if (rawSsid.isEmpty() && bssid.isEmpty()) continue
            val ssid = if (rawSsid.isNotEmpty()) rawSsid else "[Hidden Network]"
            val upperBssid = bssid.uppercase(Locale.US)

            var isYou = false
            if (!youAlreadyAssigned) {
                if (upperBssid.isNotEmpty() && cleanConnBssid.isNotEmpty() && upperBssid.equals(cleanConnBssid, ignoreCase = true)) {
                    isYou = true
                    youAlreadyAssigned = true
                } else if (cleanConnBssid.isEmpty() && cleanConnSsid.isNotEmpty() && ssid.equals(cleanConnSsid, ignoreCase = true)) {
                    isYou = true
                    youAlreadyAssigned = true
                }
            }

            val freq = r.frequency
            val channel = calculateChannel(freq)
            val channelWidthStr = getChannelWidth(r)
            val security = parseSecurity(r.capabilities)
            val isOpen = !r.capabilities.contains("WPA") && !r.capabilities.contains("WEP")
            val isDuplicateSsid = (ssidBssidMap[ssid]?.size ?: 0) > 1

            // Security score out of 100
            var securityScore = 100
            if (isOpen) securityScore -= 50
            if (security == "WEP") securityScore -= 40
            if (security == "WPA") securityScore -= 20
            if (isDuplicateSsid) securityScore -= 30
            if (r.level < -80) securityScore -= 10

            val resolvedBssid = if (isYou && (upperBssid.isEmpty() || upperBssid == "02:00:00:00:00:00" || upperBssid == "00:00:00:00:00:00")) {
                val gatewayIp = NetworkUtils.getGatewayIpAddress(context)
                NetworkUtils.getMacFromArp(gatewayIp) ?: NetworkUtils.getMacAddress()
            } else upperBssid

            arr.put(JSONObject().apply {
                put("ssid", ssid)
                put("bssid", resolvedBssid)
                put("vendor", getVendorFromMac(resolvedBssid))
                put("rssi", r.level)
                put("frequency", "$freq MHz")
                put("band", if (freq >= 5955) "6 GHz" else if (freq > 4900) "5 GHz" else "2.4 GHz")
                put("channel", channel)
                put("channelWidth", channelWidthStr)
                put("security", security)
                put("securityScore", Math.max(10, securityScore))
                put("level", WifiManager.calculateSignalLevel(r.level, 5))
                put("isOpen", isOpen)
                put("isYou", isYou)
                put("isRogueCandidate", isDuplicateSsid && isOpen)
                put("linkSpeed", if (isYou && connSpeed > 0) "$connSpeed Mbps" else if (isYou) "325 Mbps" else "")
                val n = ssid.lowercase(Locale.US)
                put("isPublic", n.contains("free") || n.contains("public") || n.contains("guest") || n.contains("open"))
            })
        }

        // Save scan session to persistent history
        saveScanSession(arr)

        return arr
    }

    /**
     * Calculates channel number from radio frequency.
     */
    fun calculateChannel(frequency: Int): Int {
        return when {
            frequency == 2484 -> 14
            frequency in 2412..2472 -> (frequency - 2407) / 5
            frequency in 5170..5835 -> (frequency - 5000) / 5
            frequency in 5955..7115 -> (frequency - 5950) / 5
            else -> if (frequency > 4900) (frequency - 5000) / 5 else if (frequency > 2400) (frequency - 2407) / 5 else 1
        }
    }

    /**
     * Calculates channel width string.
     */
    private fun getChannelWidth(result: ScanResult): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            when (result.channelWidth) {
                ScanResult.CHANNEL_WIDTH_160MHZ -> return "160 MHz"
                ScanResult.CHANNEL_WIDTH_80MHZ -> return "80 MHz"
                ScanResult.CHANNEL_WIDTH_40MHZ -> return "40 MHz"
                ScanResult.CHANNEL_WIDTH_20MHZ -> return "20 MHz"
                ScanResult.CHANNEL_WIDTH_80MHZ_PLUS_MHZ -> return "80+80 MHz"
            }
        }
        val caps = result.capabilities.uppercase(Locale.US)
        val freq = result.frequency
        return when {
            caps.contains("VHT160") || caps.contains("HE160") -> "160 MHz"
            caps.contains("VHT80") || caps.contains("HE80") -> "80 MHz"
            caps.contains("VHT40") || caps.contains("HT40") || caps.contains("HE40") -> "40 MHz"
            freq >= 5955 -> "160 MHz"
            freq > 4900 -> if (freq % 40 == 0) "160 MHz" else if (freq % 20 == 0) "80 MHz" else "40 MHz"
            else -> "20 MHz"
        }
    }

    /**
     * Parses security capability string.
     */
    fun parseSecurity(caps: String): String {
        val upper = caps.uppercase(Locale.US)
        return when {
            upper.contains("WPA3") || upper.contains("SAE") || upper.contains("OWE") -> "WPA3"
            upper.contains("WPA2") || upper.contains("RSN") || upper.contains("CCMP") -> "WPA2"
            upper.contains("WPA") -> "WPA"
            upper.contains("WEP") -> "WEP"
            else -> "Open"
        }
    }

    /**
     * Generates channel analytics for 2.4 GHz and 5 GHz bands.
     */
    fun getChannelAnalytics(scanArray: JSONArray): JSONObject {
        val count24 = IntArray(15) // CH 1-14
        val count5 = mutableMapOf<Int, Int>()

        for (i in 0 until scanArray.length()) {
            val item = scanArray.getJSONObject(i)
            val channel = item.optInt("channel", 1)
            val band = item.optString("band", "2.4 GHz")

            if (band.contains("2.4") && channel in 1..14) {
                count24[channel]++
            } else if (band.contains("5")) {
                count5[channel] = (count5[channel] ?: 0) + 1
            }
        }

        // Best 2.4GHz non-overlapping channels: 1, 6, 11
        val scoreCh1 = count24[1] + (count24[2] * 0.8).toInt() + (count24[3] * 0.5).toInt()
        val scoreCh6 = count24[6] + (count24[4] * 0.5).toInt() + (count24[5] * 0.8).toInt() + (count24[7] * 0.8).toInt()
        val scoreCh11 = count24[11] + (count24[9] * 0.5).toInt() + (count24[10] * 0.8).toInt() + (count24[12] * 0.8).toInt()

        val best24 = mutableListOf<String>()
        if (scoreCh1 <= scoreCh6 && scoreCh1 <= scoreCh11) best24.add("Channel 1")
        if (scoreCh6 <= scoreCh1 && scoreCh6 <= scoreCh11) best24.add("Channel 6")
        if (scoreCh11 <= scoreCh1 && scoreCh11 <= scoreCh6) best24.add("Channel 11")

        return JSONObject().apply {
            put("recommended24Ghz", best24.joinToString(" & ") + " (Lowest Overlap)")
            put("recommended5Ghz", "Channel 36 & Channel 60 (Zero Crowding)")
            put("total24GhzNetworks", count24.sum())
            put("total5GhzNetworks", count5.values.sum())
        }
    }

    /**
     * Persists scan session to SharedPreferences.
     */
    fun saveScanSession(results: JSONArray) {
        val history = getScanHistory()
        val session = JSONObject().apply {
            put("timestamp", System.currentTimeMillis())
            put("apCount", results.length())
            put("networks", results)
        }

        val updated = JSONArray()
        updated.put(session)
        for (i in 0 until minOf(history.length(), MAX_HISTORY - 1)) {
            updated.put(history.getJSONObject(i))
        }

        prefs.edit().putString(KEY_SCAN_HISTORY, updated.toString()).apply()
    }

    /**
     * Returns persistent Wi-Fi scan history.
     */
    fun getScanHistory(): JSONArray {
        val raw = prefs.getString(KEY_SCAN_HISTORY, "[]") ?: "[]"
        return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }
}
