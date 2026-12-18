package com.pulsebot.app

import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Нативный HTTP-мост для WebView.
 *
 * Запросы выполняются из Kotlin (HttpURLConnection), а не из JS: это обходит
 * CORS-политику браузера, поэтому приватные эндпоинты Bybit (подпись HMAC в JS,
 * заголовки X-BAPI-*) работают напрямую из приложения.
 *
 * Возвращает JSON вида {"status": 200, "body": "..."} или {"error": "..."}.
 */
class PulseHttp {

    @JavascriptInterface
    fun request(method: String, url: String, body: String?, headersJson: String?): String {
        val result = JSONObject()
        try {
            if (!url.startsWith("https://") && !url.startsWith("http://")) {
                result.put("error", "Недопустимый URL")
                return result.toString()
            }

            val connection = URL(url).openConnection() as HttpURLConnection
            connection.requestMethod = method
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.setRequestProperty("Accept", "application/json")
            connection.instanceFollowRedirects = true

            if (headersJson != null && headersJson.isNotEmpty()) {
                val headers = JSONObject(headersJson)
                val keys = headers.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    connection.setRequestProperty(key, headers.getString(key))
                }
            }

            if (!body.isNullOrEmpty()) {
                connection.doOutput = true
                connection.outputStream.use { stream ->
                    stream.write(body.toByteArray(Charsets.UTF_8))
                }
            }

            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            connection.disconnect()

            result.put("status", status)
            result.put("body", text)
        } catch (error: Exception) {
            result.put("error", error.message ?: "Сетевая ошибка")
        }
        return result.toString()
    }
}
