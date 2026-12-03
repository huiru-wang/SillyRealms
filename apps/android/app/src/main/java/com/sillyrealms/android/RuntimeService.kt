package com.sillyrealms.android

import android.app.Service
import android.content.Intent
import android.os.*
import org.json.JSONObject
import java.io.File
import java.io.OutputStreamWriter
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

internal const val WEB = "http://127.0.0.1:45760"
internal const val STAGE = "http://127.0.0.1:45761"
internal const val WATCH = 1
internal const val STATUS = 2

class RuntimeService : Service() {
    private companion object {
        // libnode supports one startup per process, including during a rapid close/reopen.
        val started = AtomicBoolean(false)
    }
    private val main = Handler(Looper.getMainLooper())
    private var client: Messenger? = null
    private var state = Bundle().apply { putString("state", "starting") }
    private val binder = Messenger(Handler(Looper.getMainLooper()) { msg ->
        if (msg.what == WATCH) {
            client = msg.replyTo
            notifyClient()
        }
        true
    })
    private val token = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    private val vault by lazy { CredentialVault(this) }
    @Volatile private var writer: OutputStreamWriter? = null
    @Volatile private var closing = false
    private external fun startNode(entry: String, fd: Int): Int

    override fun onBind(intent: Intent) = binder.binder
    private fun notifyClient() {
        try { client?.send(Message.obtain(null, STATUS).also { it.data = Bundle(state) }) }
        catch (_: RemoteException) { client = null }
    }

    private fun report(status: String, detail: String? = null) = main.post {
        if (!closing) {
            state = Bundle().apply {
                putString("state", status)
                if (status == "ready") putString("token", token)
                if (detail != null) putString("error", detail)
            }
            notifyClient()
        }
    }

    @Synchronized private fun send(message: JSONObject) {
        writer?.apply { write(message.toString()); write("\n"); flush() }
    }

    override fun onCreate() {
        super.onCreate()
        if (!started.compareAndSet(false, true)) {
            // The previous service's shutdown will exit this process. The existing
            // BIND_AUTO_CREATE binding will then attach to the fresh runtime.
            report("stopping")
            return
        }
        thread(name = "sr-runtime-control") {
            try {
                val bundle = unpackRuntime(this)
                val data = File(filesDir, "sr/data")
                check(data.isDirectory || data.mkdirs())
                android.system.Os.setenv("HOME", filesDir.path, true)
                android.system.Os.setenv("TMPDIR", cacheDir.path, true)
                System.loadLibrary("sillyrealms")
                val pair = ParcelFileDescriptor.createSocketPair()
                pair[0].use { socket ->
                    val output = ParcelFileDescriptor.dup(socket.fileDescriptor)
                    writer = ParcelFileDescriptor.AutoCloseOutputStream(output).writer()
                    val fd = pair[1].detachFd()
                    thread(name = "sr-node") {
                        val code = startNode(File(bundle, "runtime/service.cjs").path, fd)
                        if (!closing) report("failed", "本地服务已退出 ($code)")
                    }
                    send(JSONObject().put("type", "start").put("resources", bundle.path)
                        .put("root", data.path).put("token", token))
                    ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(socket.fileDescriptor))
                        .bufferedReader().useLines { lines -> lines.forEach { line ->
                            val msg = JSONObject(line)
                            when (msg.getString("type")) {
                                "ready" -> report("ready")
                                "error" -> report("failed", msg.optString("message"))
                                "credential" -> send(vault.reply(msg))
                            }
                        } }
                }
            } catch (error: Throwable) {
                report("failed", error.localizedMessage ?: error.javaClass.simpleName)
            } finally { writer?.close() }
        }
    }

    override fun onDestroy() {
        closing = true
        thread(name = "sr-shutdown") {
            try { send(JSONObject().put("type", "stop")) } catch (_: Exception) { }
        }
        // The embedded runtime is single-start. It normally exits this private process on close.
        main.postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 6000)
        super.onDestroy()
    }
}
