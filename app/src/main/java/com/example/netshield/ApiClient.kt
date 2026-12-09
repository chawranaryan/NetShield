package com.example.netshield

import com.example.netshield.BuildConfig
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Minimal blocking JSON client for the NetShield backend.
 *
 * BASE_URL now comes from BuildConfig so debug builds hit the local XAMPP
 * emulator host and release builds are forced onto HTTPS — see
 * app/build.gradle.kts. Combine this with certificate pinning in
 * network_security_config.xml before shipping: HTTPS alone stops passive
 * eavesdropping, but an attacker who already controls the WiFi (the exact
 * threat this app detects) can still MITM plain HTTPS unless the cert is
 * pinned.
 */
object ApiClient {

    private val BASE_URL = BuildConfig.API_BASE_URL.replace("\\s+".toRegex(), "").trimEnd('/')
    private val API_KEY = BuildConfig.API_KEY
    private const val TIMEOUT_MS = 6000

    init {
        require(BuildConfig.DEBUG || BASE_URL.startsWith("https://")) {
            "Release builds must not talk to a plaintext backend — set a https:// API_BASE_URL."
        }
    }

    /** Blocking POST of a JSON body. Safe to call from a JavascriptInterface method
     *  (those run off the main thread already) but never from the UI thread. */
    fun postJson(path: String, body: JSONObject): JSONObject {
        var connection: HttpURLConnection? = null
        return try {
            val url = URL("$BASE_URL/$path")
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; utf-8")
                setRequestProperty("Accept", "application/json")
                if (API_KEY.isNotEmpty()) setRequestProperty("X-API-Key", API_KEY)
            }
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }

            val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
            JSONObject(text)
        } catch (e: Exception) {
            JSONObject().apply {
                put("success", false)
                put("error", "Network error: ${e.message ?: "unreachable"}")
            }
        } finally {
            connection?.disconnect()
        }
    }
}
