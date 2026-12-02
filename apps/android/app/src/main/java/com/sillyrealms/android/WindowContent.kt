package com.sillyrealms.android

import android.content.Context
import android.os.Build
import android.view.WindowInsets
import android.widget.FrameLayout

internal class WindowContent(context: Context) : FrameLayout(context) {
    init {
        // Android 9–10 use the decor's normal system-bar fit and adjustResize.
        if (Build.VERSION.SDK_INT >= 30) {
            val types = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
            setOnApplyWindowInsetsListener { _, insets ->
                val safe = insets.getInsets(types)
                setPadding(safe.left, safe.top, safe.right, safe.bottom)
                // Children occupy the inset rectangle. Deliver only what still overlaps it.
                insets.inset(safe.left, safe.top, safe.right, safe.bottom)
            }
        }
    }
}
