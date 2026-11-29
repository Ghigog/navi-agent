package com.navi.android.safety

import com.navi.android.core.ToolHost

/** Keeps the capabilities core is told about in step with the policy: no `ui` or `screen` unless she may see. */
object SightCapabilities {
    private val SIGHT = setOf("ui", "screen")
    private val OTHER = setOf("pointing")

    fun apply(policy: SightPolicy, tools: ToolHost) =
        tools.setAllowed(if (policy.seeing) null else OTHER)

    fun bind(policy: SightPolicy, tools: ToolHost) {
        policy.onChanged { apply(policy, tools) }
        apply(policy, tools)
    }

    internal val withheld get() = SIGHT
}
