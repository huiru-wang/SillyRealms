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
            check(!activity.isDestroyed) { "Destroyed before $script" }
            SystemClock.sleep(100)
        }
        fail("Workspace did not recover: $script")
    }

    private fun cancelSystemPanel(packageName: String) {
        val ui = instrumentation.uiAutomation
        val deadline = SystemClock.elapsedRealtime() + 10_000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (ui.rootInActiveWindow?.packageName?.toString()?.contains(packageName) == true) {
                ui.executeShellCommand("input keyevent BACK").close()
                return
            }
            SystemClock.sleep(100)
        }
        fail("System panel missing: $packageName")
    }

    @Test fun cancellingFileAndMicrophoneRequestsLeavesLibraryUsable() {
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity = instrumentation.startActivitySync(intent) as MainActivity
        try {
            awaitPage("document.querySelectorAll('.book-card').length===2")
            evaluate("window.voice=[]; SRSpeech.onmessage=e=>window.voice.push(JSON.parse(e.data)); SRSpeech.postMessage(JSON.stringify({id:'test',action:'start',language:'en-US'}))")
            cancelSystemPanel("permissioncontroller")
            awaitPage("window.voice.some(e=>e.code==='voicePermission')")
            awaitPage("document.visibilityState==='visible'")
            val bounds = org.json.JSONArray(evaluate("""(() => {
                const r=document.querySelector('.title button').getBoundingClientRect()
                return [(r.x+r.width/2)*devicePixelRatio,(r.y+r.height/2)*devicePixelRatio]
            })()"""))
            val position = IntArray(2)
            instrumentation.runOnMainSync { currentWeb()!!.getLocationOnScreen(position) }
            val x=position[0]+bounds.getInt(0)
            val y=position[1]+bounds.getInt(1)
            instrumentation.uiAutomation.executeShellCommand("input tap $x $y").close()
            cancelSystemPanel("documentsui")
            awaitPage("document.visibilityState==='visible' && !document.querySelector('input[type=file]').files.length")
            evaluate("document.querySelector('.book-card').click()")
            awaitPage("!!document.querySelector('button.primary')")
        } finally { instrumentation.runOnMainSync { activity.finish() } }
    }

    private fun runtimePid(): Int {
        val manager = context.getSystemService(ActivityManager::class.java)
        return manager.runningAppProcesses.single {
            it.uid == Process.myUid() && it.processName == context.packageName + ":runtime"
        }.pid
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun foregroundAndProcessRecoveryReturnToTheSelectedWorld() {
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity = instrumentation.startActivitySync(intent) as MainActivity
        try {
            awaitPage("document.querySelectorAll('.book-card').length===2")
            evaluate("document.querySelector('.book-card').click()")
            val selected = "location.search.includes('id=') && document.body?.innerText.includes('进入世界')"
            awaitPage(selected)
            val path = evaluate("location.search")
            val originalPid = runtimePid()
            evaluate("window.testDocumentMarker = true")

            instrumentation.runOnMainSync { activity.moveTaskToBack(true) }
            instrumentation.waitForIdleSync()
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            awaitPage("document.visibilityState === 'visible' && window.testDocumentMarker && $selected")
            assertEquals(originalPid, runtimePid())

            // Kill just the renderer. The same Node process should serve the new document.
            instrumentation.runOnMainSync { assertTrue(currentWeb()!!.webViewRenderProcess!!.terminate()) }
            awaitPage("!window.testDocumentMarker && $selected")
            assertEquals(path, evaluate("location.search"))
            assertEquals(originalPid, runtimePid())

            evaluate("window.testDocumentMarker = true")
            instrumentation.runOnMainSync { activity.moveTaskToBack(true) }
            instrumentation.waitForIdleSync()
            Process.killProcess(originalPid)
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            awaitPage("!window.testDocumentMarker && $selected")
            assertEquals(path, evaluate("location.search"))
            assertNotEquals(originalPid, runtimePid())
            evaluate("document.querySelector('button.primary').click()")
            awaitPage("location.search.includes('sessionId=') && !!document.querySelector('select[aria-label=当前舞台]')")
            instrumentation.runOnMainSync {
                activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            }
            awaitPage("innerWidth > innerHeight && !!document.querySelector('iframe')")
            instrumentation.runOnMainSync { activity.onBackPressed() }
            awaitPage(selected)
            instrumentation.runOnMainSync {
                activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
            awaitPage("innerWidth < innerHeight && $selected")
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
