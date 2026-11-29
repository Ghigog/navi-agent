package com.navi.android.safety

import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import com.navi.android.R

/** The owner's deny list: banking defaults are shown but fixed; own additions can be added and removed. */
class DenyListActivity : Activity() {
    private lateinit var policy: SightPolicy
    private lateinit var list: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        policy = SightPolicy(PrefsPolicyStore.of(this), DefaultDenyList.load(this))
        val pad = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        root.addView(TextView(this).apply { setText(R.string.deny_title); textSize = 20f })
        val input = EditText(this).apply {
            setHint(R.string.deny_hint); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
        }
        root.addView(input, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        root.addView(Button(this).apply {
            setText(R.string.deny_add)
            setOnClickListener { policy.deny(input.text.toString()); input.text.clear(); render() }
        })
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(android.widget.ScrollView(this).apply { addView(list) })
        setContentView(root)
        render()
    }

    private fun render() {
        list.removeAllViews()
        policy.ownerDenied.sorted().forEach { pkg ->
            list.addView(Button(this).apply {
                text = getString(R.string.deny_remove, pkg)
                setOnClickListener { policy.allow(pkg); render() }
            })
        }
        policy.denied.minus(policy.ownerDenied).sorted().forEach { pkg ->
            list.addView(TextView(this).apply { text = getString(R.string.deny_default, pkg) })
        }
    }
}
