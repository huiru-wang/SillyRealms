package com.sillyrealms.android

import android.app.Activity
import android.content.*
import android.net.Uri
import android.os.*
import android.view.View
import android.graphics.Color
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
    private var webSession: String? = null
    private var route = WEB
    private val speech = StageSpeech(this)
    private var visible = false
    private var pageFailed = false
    private var pageVisible = false
    private var lastRendererExit: Long? = null
    private var overlay: LinearLayout? = null
    private lateinit var runtime: RuntimeConnection
    private var supported = false
    private var chooser: ValueCallback<Array<Uri>>? = null
    private data class Export(val file: File, val reply: JavaScriptReplyProxy, val id: Long)
    private var export: Export? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        windowContent = WindowContent(this)
        setContentView(windowContent)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        savedInstanceState?.getString("workspaceRoute")?.let { rememberRoute(it) }
        supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        runtime = RuntimeConnection(this, ::waitForRuntime, ::runtimeReady) { reason ->
            token = null
            pageFailed = false
            destroyWeb()
            showStatus(reason, retry = { showRecovery(); runtime.retry() })
        }
        if (supported) showStatus("正在打开 SillyRealms…")
        else showStatus("请更新 Android System WebView 或 Chrome 后重新打开 SillyRealms。")
    }

    override fun onStart() {
        super.onStart()
        visible = true
        if (supported) runtime.foreground()
    }

    override fun onStop() {
        rememberRoute(web?.url)
        visible = false
        speech.leave()
        runtime.background()
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        rememberRoute(web?.url)
        outState.putString("workspaceRoute", route)
        super.onSaveInstanceState(outState)
    }

    private fun clearStatus() {
        overlay?.let { windowContent.removeView(it) }
        overlay = null
        web?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }

    private fun showStatus(text: String, delayed: Boolean = false, retry: (() -> Unit)? = null) {
        clearStatus()
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusableInTouchMode = true
            setBackgroundColor(if (web == null) Color.TRANSPARENT else 0xcc202020.toInt())
            addView(TextView(context).apply { this.text = text; gravity = Gravity.CENTER })
            if (retry != null) addView(Button(context).apply {
                this.text = "重新连接"
                setOnClickListener { retry() }
            }, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        overlay = panel
        web?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        windowContent.addView(panel)
        panel.requestFocus()
        if (delayed && web != null) {
            panel.alpha = 0f
            panel.postDelayed({ if (overlay === panel) panel.alpha = 1f }, 500)
        }
    }

    private fun showRecovery() = showStatus("正在恢复工作区…", delayed = true)

    private fun waitForRuntime() {
        rememberRoute(web?.url)
        speech.leave()
        token = null
        pageFailed = false
        showRecovery()
    }

    private fun runtimeReady(session: String) {
        token = session
        if (pageFailed) return
        if (web != null && webSession == session) {
            if (pageVisible) clearStatus()
            return
        }
        destroyWeb()
        openWeb(session)
    }

    private fun destroyWeb() {
        speech.cancel()
        chooser?.onReceiveValue(null)
        chooser = null
        export?.file?.delete()
        export = null
        val old = web
        web = null
        webSession = null
        pageVisible = false
        old?.let { (it.parent as? ViewGroup)?.removeView(it); it.destroy() }
    }

    private fun pageFailure(reason: String) {
        pageFailed = true
        showStatus(reason, retry = {
            pageFailed = false
            lastRendererExit = null
            destroyWeb()
            showRecovery()
            token?.let(::runtimeReady)
        })
    }

    private fun rememberRoute(raw: String?) {
        if (raw == null) return
        val uri = Uri.parse(raw)
        if (!management(uri)) return
        val path = uri.encodedPath ?: return
        if (path != "/" && path != "/index.html") return
        val saved = Uri.parse(WEB).buildUpon().encodedPath(path)
        for (key in listOf("page", "id", "sessionId")) {
            uri.getQueryParameter(key)?.let { saved.appendQueryParameter(key, it) }
        }
        route = saved.build().toString()
    }

    private fun management(uri: Uri): Boolean {
        val path = uri.encodedPath ?: return false
        return uri.scheme == "http" && uri.encodedAuthority == "127.0.0.1:45860" &&
            (path == "/index.html" || (path.matches(Regex("/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]*")) &&
                path.substringAfter('/').substringBefore('/') !in setOf("api", "assets")))
    }

    private fun openWeb(session: String) {
        webSession = session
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
                    else !(uri.scheme == "http" && uri.encodedAuthority == "127.0.0.1:45861" &&
                        uri.encodedPath == "/frame.html")
            }
            override fun onPageStarted(v: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (web === v) speech.cancel()
            }

            override fun doUpdateVisitedHistory(v: WebView, url: String?, isReload: Boolean) {
                if (web === v) rememberRoute(url)
            }

            override fun onPageCommitVisible(v: WebView, url: String) {
                if (web === v && management(Uri.parse(url))) {
                    pageVisible = true
                    if (session == token && !pageFailed) clearStatus()
                }
            }

            override fun onReceivedError(v: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (web === v && request.isForMainFrame && session == token) {
                    pageFailure("无法打开工作区（${error.description}）")
                }
            }

            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (web !== v) return true
                destroyWeb()
                val now = SystemClock.elapsedRealtime()
                val repeated = lastRendererExit?.let { now - it < 30_000 } == true
                lastRendererExit = now
                if (repeated) {
                    pageFailure("页面连续退出，重新连接后将打开原页面。")
                } else {
                    showRecovery()
                    if (visible) token?.let(::runtimeReady)
                }
                return true
            }
        }
        WebViewCompat.addWebMessageListener(view, "SRAndroid", setOf(WEB)) { v, msg, origin, mainFrame, reply ->
            if (v === web && session == token && mainFrame && origin.scheme == "http" && origin.encodedAuthority == "127.0.0.1:45860"
                && management(Uri.parse(v.url ?: ""))) {
                val data = try { JSONObject(msg.data ?: "") } catch (_: Exception) { return@addWebMessageListener }
                val id = data.optLong("id")
                when (data.optString("action")) {
                    "session" -> reply.postMessage(JSONObject().put("id", id).put("value", token).toString())
                    "openLink" -> {
                        val uri = Uri.parse(data.optString("url"))
                        val result = JSONObject().put("id", id)
                        try {
                            require(uri.scheme in setOf("https", "http", "mailto"))
                            if (uri.scheme != "mailto") require(!uri.host.isNullOrEmpty() && uri.userInfo == null)
                            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                        } catch (_: Exception) {
                            result.put("error", "无法打开此链接")
                        }
                        reply.postMessage(result.toString())
                    }
                    "saveWorld" -> prepareExport(data, reply, session)
                }
            }
        }
        WebViewCompat.addWebMessageListener(view, "SRSpeech", setOf(WEB)) { v, msg, origin, mainFrame, reply ->
            if (v !== web || session != token || !visible || !mainFrame ||
                origin.scheme != "http" || origin.encodedAuthority != "127.0.0.1:45860" ||
                !management(Uri.parse(v.url ?: ""))) return@addWebMessageListener
            val data = try { JSONObject(msg.data ?: "") } catch (_: Exception) { return@addWebMessageListener }
            speech.handle(data, reply)
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, result: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (v !== web || session != token) return false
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
        windowContent.addView(view, 0)
        if (overlay != null) view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        windowContent.requestApplyInsets()
        view.loadUrl(route)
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

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == StageSpeech.PERMISSION) speech.permission(grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED)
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
        if (overlay != null || v == null) { finish(); return }
        // A same-document pushState can be skipped by WebView.canGoBack().
        v.evaluateJavascript("(() => { if (!history.state?.sr) return false; history.back(); return true })()") { handled ->
            if (web === v && handled != "true") {
                if (v.canGoBack()) v.goBack() else finish()
            }
        }
    }

    override fun onDestroy() {
        runtime.close()
        token = null
        clearStatus()
        destroyWeb()
        super.onDestroy()
    }

    private companion object { const val PICK_FILE = 11; const val SAVE_FILE = 12 }
}
