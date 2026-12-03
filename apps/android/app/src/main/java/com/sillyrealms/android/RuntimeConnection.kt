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
import android.os.RemoteException
import android.os.SystemClock

/** Main-thread owner of the Activity's single binding. Timers run only while visible. */
internal class RuntimeConnection(
    private val context: Context,
    private val waiting: () -> Unit,
    private val ready: (String) -> Unit,
    private val failed: (String) -> Unit,
) {
    private enum class State { IDLE, BINDING, STARTING, READY, FAILED }
    private var state = State.IDLE
    private var visible = false
    private var rebound = false
    private var deadline = 0L
    private var binding: Binding? = null
    private val main = Handler(Looper.getMainLooper())
    private val timeout = Runnable {
        if (state == State.BINDING && !rebound && SystemClock.uptimeMillis() < deadline) rebind()
        else fail("等待本地服务就绪超时")
    }

    fun foreground() {
        visible = true
        when (state) {
            State.IDLE -> bind()
            State.READY -> {
                state = State.STARTING
                armTimeout()
                binding?.watch()
            }
            else -> armTimeout()
        }
    }

    fun background() {
        visible = false
        deadline = 0
        main.removeCallbacks(timeout)
    }

    fun close() {
        background()
        release()
    }

    fun retry() {
        if (state == State.FAILED && visible) {
            rebound = false
            deadline = 0
            bind()
        }
    }

    private fun armTimeout() {
        main.removeCallbacks(timeout)
        if (!visible || (state != State.BINDING && state != State.STARTING)) return
        val now = SystemClock.uptimeMillis()
        if (deadline == 0L) deadline = now + 120_000
        main.postAtTime(timeout, if (state == State.BINDING) minOf(deadline, now + 8_000) else deadline)
    }

    private fun bind() {
        if (binding != null) return
        state = State.BINDING
        val next = Binding()
        binding = next
        if (context.bindService(Intent(context, RuntimeService::class.java), next, Context.BIND_AUTO_CREATE)) {
            armTimeout()
        } else {
            fail("无法连接本地服务")
        }
    }

    private fun release() {
        val old = binding
        binding = null
        if (old != null) context.unbindService(old)
    }

    private fun rebind() {
        release()
        if (rebound) {
            fail("本地服务连接未能恢复")
            return
        }
        rebound = true
        state = State.IDLE
        if (visible) bind()
    }

    private fun fail(message: String) {
        main.removeCallbacks(timeout)
        state = State.FAILED
        release()
        failed(message)
    }

    private inner class Binding : ServiceConnection {
        private var endpoint: IBinder? = null

        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            if (binding !== this) return
            endpoint = service
            state = State.STARTING
            armTimeout()
            watch()
        }

        fun watch() {
            val service = endpoint ?: return
            val replies = Messenger(Handler(Looper.getMainLooper()) { msg ->
                if (msg.what == STATUS && binding === this && endpoint === service) {
                    when (msg.data.getString("state")) {
                        "stopping" -> lost()
                        "ready" -> {
                            val session = msg.data.getString("token")
                            if (session.isNullOrEmpty()) fail("本地服务未提供授权")
                            else {
                                state = State.READY
                                rebound = false
                                deadline = 0
                                main.removeCallbacks(timeout)
                                if (visible) ready(session)
                            }
                        }
                        "failed" -> fail(msg.data.getString("error") ?: "本地服务未能启动")
                    }
                }
                true
            })
            try {
                Messenger(service).send(Message.obtain(null, WATCH).also { it.replyTo = replies })
            } catch (_: RemoteException) {
                lost()
            }
        }

        private fun lost() {
            endpoint = null
            state = State.BINDING
            waiting()
            armTimeout()
        }

        override fun onServiceDisconnected(name: ComponentName) {
            if (binding === this) lost() // The OS can reconnect this binding.
        }

        override fun onBindingDied(name: ComponentName) {
            if (binding !== this) return
            waiting()
            rebind()
        }

        override fun onNullBinding(name: ComponentName) {
            if (binding === this) fail("本地服务拒绝连接")
        }
    }
}
