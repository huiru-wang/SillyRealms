package com.sillyrealms.android

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

class RuntimeSmokeTest {
    @Test fun encryptedCredentialsSurviveReopenAndCanBeRemoved() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        fun operation(method:String): JSONObject {
            val message = JSONObject().put("id",1).put("ref","sr:"+"a".repeat(64)+":test:demo")
                .put("method",method).put("secret","test-secret")
            return CredentialVault(context).reply(message).also { assertFalse(it.optBoolean("failed")) }
        }
        operation("set")
        try {
            assertEquals("test-secret",operation("get").getString("value"))
            assertFalse(context.getSharedPreferences("model-credentials",Context.MODE_PRIVATE).all.values.contains("test-secret"))
        } finally { operation("delete") }
        assertFalse(operation("has").getBoolean("value"))
    }
    @Test fun embeddedServerLoadsPackagedWorkspaceAndIsolatesStage() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val events = ArrayBlockingQueue<Message>(1)
        val receiver = Messenger(Handler(Looper.getMainLooper()) { message ->
            if (message.data.getString("state") in setOf("ready", "failed")) events.offer(Message.obtain(message))
            true
        })
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                Messenger(binder).send(Message.obtain(null, WATCH).also { it.replyTo = receiver })
            }
            override fun onServiceDisconnected(name: ComponentName) { }
        }
        check(context.bindService(Intent(context, RuntimeService::class.java), connection, Context.BIND_AUTO_CREATE))
        try {
            val status = requireNotNull(events.poll(120, TimeUnit.SECONDS)) { "Android runtime startup timed out" }.data
            assertEquals(status.getString("error"), "ready", status.getString("state"))
            val token = requireNotNull(status.getString("token"))
            fun get(url: String, authenticated: Boolean = false): Pair<Int, String> {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.connectTimeout = 5000
                conn.readTimeout = 10000
                try {
                    if (authenticated) conn.setRequestProperty("x-sr-desktop-session", token)
                    return conn.responseCode to (if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else "")
                } finally { conn.disconnect() }
            }
            assertEquals(403, get("$WEB/api/v1/deployment").first)
            assertEquals(404, get("$STAGE/api/v1/deployment").first)
            assertEquals(200, get("$STAGE/frame.html").first)
            assertEquals(404, get("$STAGE/world-component.html").first)
            for (path in listOf("worlds", "providers/models")) {
                val (code, body) = get("$WEB/api/v1/$path", true)
                assertEquals(200, code)
                assertTrue(JSONObject(body).getJSONObject("data").getJSONArray("items").length() > 0)
            }
        } finally { context.unbindService(connection) }
    }
}
