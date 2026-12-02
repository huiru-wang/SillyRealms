package com.sillyrealms.android

import android.graphics.Insets
import android.view.View.MeasureSpec
import android.view.WindowInsets
import android.view.WindowInsets.Type
import android.webkit.WebView
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test

@SdkSuppress(minSdkVersion = 30)
class WindowContentTest {
    @Test fun webViewBoundsFollowBarsCutoutAndDockedKeyboard() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val root = WindowContent(instrumentation.targetContext)
            val web = WebView(root.context)
            root.addView(web)
            try {
                fun checkLayout(width: Int, height: Int, cutoutLeft: Int, keyboard: Int) {
                    val insets = WindowInsets.Builder()
                        .setInsets(Type.statusBars(), Insets.of(0, 32, 0, 0))
                        .setInsets(Type.navigationBars(), Insets.of(0, 0, 0, 24))
                        .setInsets(Type.displayCutout(), Insets.of(cutoutLeft, 0, 0, 0))
                        .setInsets(Type.ime(), Insets.of(0, 0, 0, keyboard))
                        .build()
                    val remaining = root.dispatchApplyWindowInsets(insets)
                    root.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
                    root.layout(0, 0, width, height)
                    assertEquals(cutoutLeft, web.left)
                    assertEquals(32, web.top)
                    assertEquals(width, web.right)
                    assertEquals(height - maxOf(24, keyboard), web.bottom)
                    assertEquals(Insets.NONE, remaining.getInsets(Type.systemBars() or Type.displayCutout() or Type.ime()))
                }
                checkLayout(600, 1200, 0, 0)
                checkLayout(600, 1200, 0, 440)
                checkLayout(600, 1200, 0, 0)
                checkLayout(1200, 600, 48, 220)
            } finally {
                root.removeView(web)
                web.destroy()
            }
        }
    }
}
