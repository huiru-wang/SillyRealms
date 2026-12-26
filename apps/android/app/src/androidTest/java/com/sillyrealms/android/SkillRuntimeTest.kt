package com.sillyrealms.android

import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.ActivityInfo
import android.os.*
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class SkillRuntimeTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    private fun archive(): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            fun add(path: String, text: String) {
                zip.putNextEntry(ZipEntry(path))
                zip.write(text.toByteArray())
                zip.closeEntry()
            }
            add("manifest.json", """{"specVersion":"0.1","id":"test/skill","version":"1.0.0","name":"Menu"}""")
            add("skills/menu/SKILL.md", "---\ndescription: Calculate a quote.\n---\nUse scripts/quote.js")
            add("skills/menu/scripts/quote.js", "({run:({count})=>count*4})")
        }
        return out.toByteArray()
    }

    private fun checkCatalog(install: Boolean): String {
        val events = ArrayBlockingQueue<Message>(1)
        val receiver = Messenger(Handler(Looper.getMainLooper()) { message ->
            if (message.data.getString("state") in setOf("ready", "failed")) events.offer(Message.obtain(message))
            true
        })
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                Messenger(binder).send(Message.obtain(null, WATCH).also { it.replyTo = receiver })
            }
            override fun onServiceDisconnected(name: ComponentName) {}
        }
        check(context.bindService(Intent(context, RuntimeService::class.java), connection, Context.BIND_AUTO_CREATE))
        try {
            val status = requireNotNull(events.poll(120, TimeUnit.SECONDS)).data
            assertEquals("ready", status.getString("state"))
            fun request(path: String, bytes: ByteArray? = null, type: String = "application/zip"): JSONObject {
                val conn = URL("$WEB/api/v1/$path").openConnection() as HttpURLConnection
                try {
                    conn.connectTimeout = 5000
                    conn.readTimeout = 10000
                    conn.setRequestProperty("x-sr-desktop-session", requireNotNull(status.getString("token")))
                    if (bytes != null) {
                        conn.doOutput = true
                        conn.setRequestProperty("Content-Type", type)
                        conn.outputStream.use { it.write(bytes) }
                    }
                    return JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).getJSONObject("data")
                } finally { conn.disconnect() }
            }
            if (install) {
                val preview = request("plugins/inspect", archive())
                val confirmation = JSONObject().put("installId", preview.getString("installId"))
                request("plugins/install", confirmation.toString().toByteArray(), "application/json")
            }
            val providers = request("agent-definitions/extensions").getJSONArray("providers")
            val provider = (0 until providers.length()).map { providers.getJSONObject(it) }.single { it.getString("id") == "test/skill" }
            assertTrue(provider.getBoolean("enabled"))
            val skill = provider.getJSONArray("skills").getJSONObject(0)
            assertEquals("menu", skill.getString("name"))
            return skill.getString("revision")
        } finally { context.unbindService(connection) }
    }

    @Test fun survivesRotationAndRuntimeRestart() {
        val activity = instrumentation.startActivitySync(intent) as MainActivity
        try {
            val revision = checkCatalog(true)
            instrumentation.runOnMainSync { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
            instrumentation.waitForIdleSync()
            assertEquals(revision, checkCatalog(false))
            val pid = context.getSystemService(ActivityManager::class.java).runningAppProcesses.single {
                it.uid == android.os.Process.myUid() && it.processName == context.packageName + ":runtime"
            }.pid
            instrumentation.runOnMainSync { activity.moveTaskToBack(true) }
            instrumentation.waitForIdleSync()
            android.os.Process.killProcess(pid)
            context.startActivity(intent)
            assertEquals(revision, checkCatalog(false))
        } finally { instrumentation.runOnMainSync { activity.finish() } }
    }
}
