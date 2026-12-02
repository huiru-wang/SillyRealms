package com.sillyrealms.android

import android.app.Activity
import android.content.*
import android.net.Uri
import android.os.*
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.*
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private lateinit var windowContent: WindowContent
    private var web: WebView? = null
    private var token: String? = null
    private var bound = false
    private var chooser: ValueCallback<Array<Uri>>? = null
    private data class Export(val file: File, val reply: JavaScriptReplyProxy, val id: Long)
    private var export: Export? = null

    private val replies = Messenger(Handler(Looper.getMainLooper()) { msg ->
        if (msg.what == STATUS && bound) {
            when (msg.data.getString("state")) {
                "ready" -> if (web == null) openWeb(requireNotNull(msg.data.getString("token")))
                "failed" -> failure(msg.data.getString("error") ?: "本地服务未能启动")
            }
        }
        true
    })
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            try { Messenger(service).send(Message.obtain(null, WATCH).also { it.replyTo = replies }) }
            catch (_: RemoteException) { failure("本地服务连接失败") }
        }
        override fun onServiceDisconnected(name: ComponentName) = failure("本地服务已断开")
        override fun onBindingDied(name: ComponentName) = failure("本地服务需要重新启动")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        windowContent = WindowContent(this)
        setContentView(windowContent)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        connect()
    }

    private fun status(text: String, retry: Boolean = false) {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(32, 32, 32, 32)
            addView(TextView(context).apply { this.text = text })
            if (retry) addView(Button(context).apply { this.text = "重试"; setOnClickListener { connect() } })
        }
        windowContent.removeAllViews()
        windowContent.addView(layout)
    }

    private fun connect() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            status("请更新 Android System WebView 或 Chrome 后重新打开 SillyRealms。")
            return
        }
        status("正在打开 SillyRealms…")
        bound = bindService(Intent(this, RuntimeService::class.java), connection, Context.BIND_AUTO_CREATE)
        if (!bound) status("无法连接本地服务", true)
    }

    private fun disconnect() {
        token = null
        if (bound) { bound = false; unbindService(connection) }
        chooser?.onReceiveValue(null)
        chooser = null
        export?.file?.delete()
        export = null
        web?.let { (it.parent as? ViewGroup)?.removeView(it); it.destroy() }
        web = null
    }

    private fun failure(text: String) {
        disconnect()
        if (!isDestroyed && !isFinishing) status(text, true)
    }

    private fun management(uri: Uri): Boolean {
        val path = uri.encodedPath ?: return false
        return uri.scheme == "http" && uri.encodedAuthority == "127.0.0.1:45760" &&
            (path == "/index.html" || (path.matches(Regex("/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]*")) &&
                path.substringAfter('/').substringBefore('/') !in setOf("api", "assets")))
    }

    private fun openWeb(session: String) {
        token = session
        val view = WebView(this)
        web = view
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                return if (request.isForMainFrame) !management(uri)
                    else !(uri.scheme == "http" && uri.encodedAuthority == "127.0.0.1:45761" &&
                        uri.encodedPath in setOf("/frame.html", "/world-component.html"))
            }
            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                failure("页面进程已退出，可以重新打开工作区")
                return true
            }
        }
        WebViewCompat.addWebMessageListener(view, "SRAndroid", setOf(WEB)) { v, msg, origin, mainFrame, reply ->
            if (v === web && mainFrame && origin.scheme == "http" && origin.encodedAuthority == "127.0.0.1:45760"
                && management(Uri.parse(v.url ?: ""))) {
                val data = try { JSONObject(msg.data ?: "") } catch (_: Exception) { return@addWebMessageListener }
                val id = data.optLong("id")
                when (data.optString("action")) {
                    "session" -> reply.postMessage(JSONObject().put("id", id).put("value", token).toString())
                    "saveWorld" -> prepareExport(data, reply, session)
                }
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, result: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null)
                chooser = result
                // The WebChromeClient callback omits frame identity. Only the host document may pick a file.
                v.evaluateJavascript("""(() => {
                    const data = document.documentElement.dataset;
                    const opened = Number(data.srFilePicker);
                    delete data.srFilePicker;
                    return Number.isFinite(opened) && performance.now() - opened < 1500 &&
                        !(document.activeElement instanceof HTMLIFrameElement);
                })()""") { allowed ->
                    if (chooser !== result) return@evaluateJavascript
                    if (allowed == "true") {
                        try {
                            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                .setType("*/*"), PICK_FILE)
                        } catch (_: ActivityNotFoundException) { chooser = null; result.onReceiveValue(null) }
                    } else { chooser = null; result.onReceiveValue(null) }
                }
                return true
            }
        }
        windowContent.removeAllViews()
        windowContent.addView(view)
        windowContent.requestApplyInsets()
        view.loadUrl(WEB)
    }

    private fun prepareExport(data: JSONObject, reply: JavaScriptReplyProxy, session: String) {
        val id = data.optLong("id")
        val world = data.optString("world")
        val kind = data.optString("kind")
        if (export != null || !world.matches(Regex("[a-zA-Z0-9_-]+")) || kind !in setOf("export", "original")) {
            replyError(reply, id, "无法开始导出")
            return
        }
        val item = Export(File.createTempFile("sr-export-", ".tmp", cacheDir), reply, id)
        export = item
        thread(name = "sr-export") {
            try {
                val conn = URL("$WEB/api/v1/worlds/$world/$kind").openConnection() as HttpURLConnection
                val filename: String
                val mime: String
                try {
                    conn.instanceFollowRedirects = false
                    conn.setRequestProperty("x-sr-desktop-session", session)
                    conn.connectTimeout = 10000
                    conn.readTimeout = 60000
                    require(conn.responseCode == 200) { "导出失败（HTTP ${conn.responseCode}）" }
                    val header = conn.getHeaderField("Content-Disposition") ?: error("无效的导出响应")
                    val encoded = Regex("filename\\*=UTF-8''([^;]+)").find(header)?.groupValues?.get(1)
                    filename = (encoded?.let(Uri::decode) ?: Regex("filename=\"([^\"]+)\"").find(header)?.groupValues?.get(1)
                        ?: "world.zip").substringAfterLast('/').substringAfterLast('\\')
                    mime = conn.contentType?.substringBefore(';') ?: "application/octet-stream"
                    conn.inputStream.use { input -> item.file.outputStream().use { input.copyTo(it) } }
                } finally { conn.disconnect() }
                runOnUiThread {
                    if (export === item) {
                        try { startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(mime).putExtra(Intent.EXTRA_TITLE, filename), SAVE_FILE) }
                        catch (_: ActivityNotFoundException) { finishExport(item, "系统文件选择器不可用") }
                    } else item.file.delete()
                }
            } catch (e: Exception) { runOnUiThread { finishExport(item, e.localizedMessage ?: "导出失败") } }
        }
    }

    private fun replyError(reply: JavaScriptReplyProxy, id: Long, message: String) =
        reply.postMessage(JSONObject().put("id", id).put("error", message).toString())

    private fun finishExport(item: Export, error: String? = null) {
        item.file.delete()
        if (export !== item) return
        export = null
        if (error != null) replyError(item.reply, item.id, error)
        else item.reply.postMessage(JSONObject().put("id", item.id).toString())
    }

    @Deprecated("Android activity result compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        if (requestCode == PICK_FILE) {
            chooser?.onReceiveValue(uri?.let { arrayOf(it) })
            chooser = null
        } else if (requestCode == SAVE_FILE) {
            val item = export ?: return
            if (uri == null) { finishExport(item, "导出已取消"); return }
            thread(name = "sr-save-document") {
                val error = runCatching {
                    val output = contentResolver.openOutputStream(uri, "wt") ?: error("无法写入文件")
                    output.use { dest -> item.file.inputStream().use { it.copyTo(dest) } }
                }.exceptionOrNull()
                runOnUiThread { finishExport(item, error?.localizedMessage) }
            }
        }
    }

    @Deprecated("Android back navigation compatibility")
    override fun onBackPressed() = back()

    private fun back() {
        val v = web
        if (v != null && v.canGoBack()) v.goBack() else finish()
    }

    override fun onDestroy() { disconnect(); super.onDestroy() }

    private companion object { const val PICK_FILE = 11; const val SAVE_FILE = 12 }
}
