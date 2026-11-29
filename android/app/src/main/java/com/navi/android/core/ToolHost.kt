package com.navi.android.core

/** What a tool handler returns. */
sealed interface ToolOutcome {
    data class Ok(val data: Any? = null) : ToolOutcome
    data class Failed(val reason: String) : ToolOutcome
}

fun interface ToolHandler {
    fun handle(call: Call): ToolOutcome
}

/**
 * The extension point later tickets use without editing this file: they `register` a tool under a
 * capability and `setAllowed` narrows what is offered. Capabilities sent to core are the registered
 * ones that are allowed.
 */
class ToolHost(private val now: () -> Long = System::currentTimeMillis) {
    private class Entry(val capability: String, val handler: ToolHandler)

    private val tools = LinkedHashMap<String, Entry>()
    private var allowed: Set<String>? = null
    private var onCapabilitiesChanged: (List<String>) -> Unit = {}

    @Synchronized
    fun register(capability: String, toolName: String, handler: ToolHandler) {
        tools[toolName] = Entry(capability, handler)
        notifyChanged()
    }

    /** Narrow what is offered to these capabilities; null offers everything registered. */
    @Synchronized
    fun setAllowed(capabilities: Set<String>?) {
        allowed = capabilities
        notifyChanged()
    }

    @Synchronized
    fun capabilities(): List<String> =
        tools.values.map { it.capability }.distinct().filter { allowed?.contains(it) ?: true }

    /** Called with the new list whenever registration or the allowed set changes it. */
    @Synchronized
    fun onCapabilitiesChanged(listener: (List<String>) -> Unit) {
        onCapabilitiesChanged = listener
    }

    private fun notifyChanged() = onCapabilitiesChanged(capabilities())

    /** Always answers: an unknown, disallowed, failing or too-slow tool becomes ok=false in plain words. */
    fun handle(call: Call): Result {
        val entry = synchronized(this) { tools[call.tool] }
        if (entry == null || !capabilities().contains(entry.capability)) {
            return Result(call.callId, false, reason = "I have no ${call.tool} tool on this phone.")
        }
        val started = now()
        if (call.deadlineMs <= 0) return expired(call)
        val outcome = try {
            entry.handler.handle(call)
        } catch (e: Exception) {
            ToolOutcome.Failed("The ${call.tool} tool failed: ${e.message ?: "unknown error"}.")
        }
        if (now() - started > call.deadlineMs) return expired(call)
        return when (outcome) {
            is ToolOutcome.Ok -> Result(call.callId, true, outcome.data)
            is ToolOutcome.Failed -> Result(call.callId, false, reason = outcome.reason)
        }
    }

    private fun expired(call: Call) = Result(call.callId, false, reason = "The ${call.tool} request ran past its deadline.")
}
