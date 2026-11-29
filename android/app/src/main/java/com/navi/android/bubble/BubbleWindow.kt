package com.navi.android.bubble

import android.app.KeyguardManager
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.navi.android.R
import com.navi.android.overlay.Vec

/**
 * The speech bubble (NAV-112 rule): a TYPE_APPLICATION_OVERLAY window that is never focusable, so
 * the app beneath keeps its focus and keyboard. Styled like src/renderer/bubble.html: dark card,
 * 14px radius, her tint on the edge, 13px text, small pill buttons; it fades in and out.
 * All calls are main-thread.
 */
class BubbleWindow(private val context: Context) : BubbleView {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private var root: LinearLayout? = null
    private var params: WindowManager.LayoutParams? = null
    private var fairy = Vec(0f, 0f)
    private var fairySize = 0f
    private var tint = Color.argb(255, 255, 255, 255)
    var onPress: (String) -> Unit = {}

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, context.resources.displayMetrics)

    /** Her tint (from her emotion events) shown on the bubble's edge. */
    fun setTint(r: Int, g: Int, b: Int) { tint = Color.rgb(r.coerceIn(0, 255), g.coerceIn(0, 255), b.coerceIn(0, 255)) }

    /** Follows her: called with her window's top-left each time she moves. */
    fun follow(position: Vec, size: Float) {
        fairy = position; fairySize = size
        main.post { place() }
    }

    override fun show(spec: BubbleSpec) { main.post { render(spec) } }

    override fun hide() {
        main.post {
            val v = root ?: return@post
            root = null
            v.animate().alpha(0f).setDuration(BubbleSpecs.FADE_MS).withEndAction {
                if (v.isAttachedToWindow) windowManager.removeView(v)
            }.start()
        }
    }

    private fun render(spec: BubbleSpec) {
        root?.let { if (it.isAttachedToWindow) windowManager.removeView(it) }
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            contentDescription = context.getString(R.string.bubble_description)
            setPadding(dp(12f).toInt(), dp(10f).toInt(), dp(12f).toInt(), dp(10f).toInt())
            background = GradientDrawable().apply {
                cornerRadius = dp(14f)
                setColor(Color.argb(240, 22, 23, 30))
                setStroke(dp(1.5f).toInt(), tint)
            }
            alpha = 0f
        }
        card.addView(TextView(context).apply {
            text = spec.text
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.rgb(0xe9, 0xe9, 0xef))
            setLineSpacing(0f, 1.1f)
        })
        if (spec.buttons.isNotEmpty()) {
            val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
            spec.buttons.forEach { b ->
                row.addView(Button(context).apply {
                    text = b.label
                    isAllCaps = false
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTextColor(Color.rgb(0xe9, 0xe9, 0xef))
                    minHeight = dp(36f).toInt(); minimumHeight = minHeight
                    minWidth = 0; minimumWidth = 0
                    setPadding(dp(10f).toInt(), 0, dp(10f).toInt(), 0)
                    background = GradientDrawable().apply { cornerRadius = dp(8f); setColor(Color.argb(26, 255, 255, 255)) }
                    setOnClickListener { onPress(b.action) }
                }, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8f).toInt(); marginEnd = dp(6f).toInt() })
            }
            card.addView(row)
        }
        val width = dp(BubbleSpecs.WIDTH_DP.toFloat()).toInt()
        val lp = WindowManager.LayoutParams(
            width, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, BubbleSpecs.WINDOW_FLAGS, PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START }
        root = card; params = lp
        windowManager.addView(card, lp)
        card.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        place()
        card.animate().alpha(1f).setDuration(BubbleSpecs.FADE_MS).start()
    }

    private fun place() {
        val v = root ?: return
        val lp = params ?: return
        val m = context.resources.displayMetrics
        val p = bubblePosition(
            fairy, fairySize, lp.width.toFloat(), v.measuredHeight.toFloat(),
            m.widthPixels.toFloat(), m.heightPixels.toFloat(), dp(BubbleSpecs.MARGIN_DP.toFloat()),
        )
        lp.x = p.x.toInt(); lp.y = p.y.toInt()
        if (v.isAttachedToWindow) windowManager.updateViewLayout(v, lp)
    }

    /** Screen on and not locked: the phone is in use. */
    fun inUse(): Boolean =
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive &&
            !(context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked
}

/** A [Timer] on the main looper. */
class MainTimer : Timer {
    private val main = Handler(Looper.getMainLooper())
    override fun after(ms: Long, task: () -> Unit): () -> Unit {
        val r = Runnable { task() }
        main.postDelayed(r, ms)
        return { main.removeCallbacks(r) }
    }
}
