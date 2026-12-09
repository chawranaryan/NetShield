package com.example.netshield

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * SecurityLogManager — persistent threat log store backed by SharedPreferences.
 *
 * Each log entry JSON shape:
 * {
 *   "id":       "L<timestamp>",
 *   "event":    "ARP Poisoning",
 *   "time":     1234567890123,    // epoch ms
 *   "desc":     "Full description…",
 *   "icon":     "warning",
 *   "color":    "text-red-500",
 *   "severity": "HIGH" | "MEDIUM" | "LOW",
 *   "resolved": false
 * }
 */
class SecurityLogManager(context: Context) {

    private val prefs = context.getSharedPreferences("NetShieldLogs", Context.MODE_PRIVATE)

    companion object {
        private const val KEY_LOGS    = "attack_history"
        private const val MAX_ENTRIES = 200          // cap log size
    }

    // ─────────────────────────────────────────
    //  WRITE
    // ─────────────────────────────────────────

    private val executor = java.util.concurrent.Executors.newSingleThreadExecutor()

    fun logThreat(type: String, detail: String) {
        val logs   = getLogs()
        val newLog = JSONObject().apply {
            put("id",       "L${System.currentTimeMillis()}")
            put("event",    type)
            put("time",     System.currentTimeMillis())
            put("desc",     detail)
            put("icon",     iconFor(type))
            put("color",    colorFor(type))
            put("severity", severityFor(type))
            put("resolved", false)
        }

        // Prepend so newest is first
        val updated = JSONArray()
        updated.put(newLog)
        for (i in 0 until minOf(logs.length(), MAX_ENTRIES - 1)) {
            updated.put(logs.getJSONObject(i))
        }

        prefs.edit().putString(KEY_LOGS, updated.toString()).apply()

        // Sync threat entry to backend server asynchronously
        executor.execute {
            try {
                val baseUrl = BuildConfig.API_BASE_URL.replace("\\s+".toRegex(), "").trimEnd('/')
                val url = java.net.URL("$baseUrl/upload_log.php")
                val conn = url.openConnection() as java.net.HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 3000
                conn.readTimeout = 3000
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; utf-8")
                conn.setRequestProperty("X-API-Key", "netshield-prod-key-77b2a9c1f")
                conn.outputStream.use { os ->
                    val bytes = newLog.toString().toByteArray(charset("utf-8"))
                    os.write(bytes, 0, bytes.size)
                }
                val code = conn.responseCode
                android.util.Log.d("NetShieldLogSync", "Log sync status: $code")
                conn.disconnect()
            } catch (e: Exception) {
                android.util.Log.d("NetShieldLogSync", "Backend log sync offline: ${e.message}")
            }
        }
    }

    // ─────────────────────────────────────────
    //  READ
    // ─────────────────────────────────────────

    fun getLogs(): JSONArray {
        val raw = prefs.getString(KEY_LOGS, "[]") ?: "[]"
        val parsed = try { JSONArray(raw) } catch (_: Exception) { return JSONArray() }
        val filtered = JSONArray()
        var removedInformational = false
        for (i in 0 until parsed.length()) {
            val entry = parsed.optJSONObject(i) ?: continue
            if (entry.optString("event").equals("Limited Detection Mode", ignoreCase = true)) {
                removedInformational = true
                continue
            }
            filtered.put(entry)
        }
        if (removedInformational) {
            prefs.edit().putString(KEY_LOGS, filtered.toString()).apply()
        }
        return filtered
    }

    /**
     * Returns logs filtered by severity and/or event type.
     * Pass null to skip that filter.
     */
    fun getFilteredLogs(severity: String? = null, eventType: String? = null): JSONArray {
        val all      = getLogs()
        val filtered = JSONArray()
        for (i in 0 until all.length()) {
            val entry = all.getJSONObject(i)
            val matchSev   = severity  == null || entry.optString("severity")  == severity
            val matchEvent = eventType == null || entry.optString("event").contains(eventType, ignoreCase = true)
            if (matchSev && matchEvent) filtered.put(entry)
        }
        return filtered
    }

    fun getById(id: String): JSONObject? {
        val all = getLogs()
        for (i in 0 until all.length()) {
            val entry = all.getJSONObject(i)
            if (entry.optString("id") == id) return entry
        }
        return null
    }

    fun markResolved(id: String) {
        val all = getLogs()
        for (i in 0 until all.length()) {
            val entry = all.getJSONObject(i)
            if (entry.optString("id") == id) {
                entry.put("resolved", true)
                break
            }
        }
        prefs.edit().putString(KEY_LOGS, all.toString()).apply()
    }

    // ─────────────────────────────────────────
    //  DELETE
    // ─────────────────────────────────────────

    fun clearLogs() {
        prefs.edit().remove(KEY_LOGS).apply()
    }

    // ─────────────────────────────────────────
    //  STATS
    // ─────────────────────────────────────────

    fun getStats(): JSONObject {
        val logs   = getLogs()
        var high   = 0; var medium = 0; var low = 0
        for (i in 0 until logs.length()) {
            when (logs.getJSONObject(i).optString("severity")) {
                "HIGH"   -> high++
                "MEDIUM" -> medium++
                "LOW"    -> low++
            }
        }
        return JSONObject().apply {
            put("total",    logs.length())
            put("high",     high)
            put("medium",   medium)
            put("low",      low)
            put("resolved", countResolved(logs))
        }
    }

    private fun countResolved(logs: JSONArray): Int {
        var n = 0
        for (i in 0 until logs.length()) {
            if (logs.getJSONObject(i).optBoolean("resolved")) n++
        }
        return n
    }

    // ─────────────────────────────────────────
    //  HELPERS
    // ─────────────────────────────────────────

    private fun iconFor(type: String): String = when {
        type.contains("ARP",      ignoreCase = true) -> "pest_control"
        type.contains("MITM",     ignoreCase = true) -> "man_in_the_middle"
        type.contains("DNS",      ignoreCase = true) -> "dns"
        type.contains("Twin",     ignoreCase = true) -> "wifi_tethering_error"
        type.contains("Public",   ignoreCase = true) -> "wifi_lock"
        type.contains("Open",     ignoreCase = true) -> "lock_open"
        else                                         -> "warning"
    }

    private fun colorFor(type: String): String = when (severityFor(type)) {
        "HIGH"   -> "text-red-500"
        "MEDIUM" -> "text-amber-400"
        else     -> "text-yellow-300"
    }

    private fun severityFor(type: String): String = when {
        type.contains("MITM",   ignoreCase = true) -> "HIGH"
        type.contains("ARP",    ignoreCase = true) -> "HIGH"
        type.contains("DNS",    ignoreCase = true) -> "HIGH"
        type.contains("Twin",   ignoreCase = true) -> "HIGH"
        type.contains("Public", ignoreCase = true) -> "MEDIUM"
        type.contains("Open",   ignoreCase = true) -> "MEDIUM"
        else                                       -> "LOW"
    }
}
