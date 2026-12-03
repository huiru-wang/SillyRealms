package com.sillyrealms.android

import android.app.ActivityManager
import android.content.Intent
import android.os.Process
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

class RuntimeRecoveryTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private lateinit var activity: MainActivity

    private fun currentWeb(): WebView? {
        val content = activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as WindowContent
        return (0 until content.childCount).map(content::getChildAt).filterIsInstance<WebView>().firstOrNull()
    }

    private fun evaluate(script: String): String? {
        val result = ArrayBlockingQueue<String>(1)
        instrumentation.runOnMainSync {
            val web = currentWeb()
            if (web == null) result.offer("null")
            else web.evaluateJavascript(script) { result.offer(it ?: "null") }
        }
        return result.poll(2, TimeUnit.SECONDS)
    }

    private fun awaitPage(script: String) {
        val deadline = SystemClock.elapsedRealtime() + 120_000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (evaluate(script) == "true") return
            SystemClock.sleep(100)
        }
        fail("Workspace did not recover: $script")
    }

    private fun runtimePid(): Int {
        val manager = context.getSystemService(ActivityManager::class.java)
        return manager.runningAppProcesses.single {
            it.uid == Process.myUid() && it.processName == context.packageName + ":runtime"
        }.pid
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun foregroundAndProcessRecoveryReturnToTheSelectedWorldTab() {
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity = instrumentation.startActivitySync(intent) as MainActivity
        try {
            awaitPage("!!document.querySelector('[data-page-header]')")
            instrumentation.runOnMainSync { currentWeb()!!.loadUrl(WEB + "/worlds") }
            awaitPage("!!document.querySelector('button strong[title]')")
            evaluate("document.querySelector('button strong[title]').closest('button').click()")
            val tab = "document.querySelector('[data-world-section=characters]')"
            awaitPage("!!$tab")
            evaluate("$tab.click()")
            val selected = "$tab?.getAttribute('aria-current') === 'page'"
            awaitPage(selected)
            val path = evaluate("location.pathname")
            val originalPid = runtimePid()
            evaluate("window.testDocumentMarker = true")

            instrumentation.runOnMainSync { activity.moveTaskToBack(true) }
            instrumentation.waitForIdleSync()
            context.startActivity(Intent(intent).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            awaitPage("document.visibilityState === 'visible' && window.testDocumentMarker && $selected")
            assertEquals(originalPid, runtimePid())

            // Kill just the renderer. The same Node process should serve the new document.
            instrumentation.runOnMainSync { assertTrue(currentWeb()!!.webViewRenderProcess!!.terminate()) }
            awaitPage("!window.testDocumentMarker && $selected")
            assertEquals(path, evaluate("location.pathname"))
            assertEquals(originalPid, runtimePid())

            evaluate("window.testDocumentMarker = true")
            instrumentation.runOnMainSync { activity.moveTaskToBack(true) }
            instrumentation.waitForIdleSync()
            Process.killProcess(originalPid)
            context.startActivity(Intent(intent).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            awaitPage("!window.testDocumentMarker && $selected")
            assertEquals(path, evaluate("location.pathname"))
            assertNotEquals(originalPid, runtimePid())
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
