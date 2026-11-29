package com.navi.android.sight

import com.navi.android.overlay.Box
import com.navi.android.safety.SightNode
import com.navi.android.safety.SightPolicy
import org.json.JSONArray
import org.json.JSONObject

/** What the mapper needs of an `AccessibilityNodeInfo`; the service adapts the real one, tests fake it. */
interface SourceNode {
    val className: String?
    val text: String?
    val description: String?
    val isPassword: Boolean
    val isEnabled: Boolean
    val isFocused: Boolean
    val isClickable: Boolean
    val bounds: Box
    val children: List<SourceNode>
}

/** The roles of `src/shared/ui-protocol.ts`, as the strings core's tools already speak. */
object UiRole {
    fun of(node: SourceNode): String {
        if (node.isPassword) return "secureField"
        val c = node.className.orEmpty().substringAfterLast('.')
        return when {
            c == "EditText" || c.endsWith("AutoCompleteTextView") -> "textField"
            c == "RadioButton" -> "radio"
            c == "CheckBox" || c == "Switch" || c == "SwitchCompat" || c == "ToggleButton" || c == "CheckedTextView" -> "checkbox"
            c.endsWith("Button") -> "button"
            c == "SeekBar" || c == "RatingBar" -> "slider"
            c == "TabWidget" || c == "TabLayout" -> "tab"
            c == "ImageView" -> if (node.isClickable) "button" else "image"
            c == "TextView" -> if (node.isClickable) "button" else "text"
            c == "ListView" || c == "RecyclerView" || c == "GridView" || c == "AbsListView" -> "list"
            c == "ScrollView" || c == "HorizontalScrollView" || c == "NestedScrollView" -> "scrollArea"
            c == "PopupWindow" || c == "Dialog" -> "window"
            c.endsWith("Layout") || c == "ViewGroup" || c == "View" -> if (node.isClickable) "row" else "group"
            else -> "other"
        }
    }
}

/** Stable, bounded handles: the same node keeps its handle across observations until evicted. */
class HandleRegistry(private val capacity: Int = 2_000) {
    private var next = 0
    private val handles = object : LinkedHashMap<Any, String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Any, String>?) = size > capacity
    }

    @Synchronized
    fun handleFor(node: Any): String = handles.getOrPut(node) { "h${++next}" }
}

/**
 * Maps a node tree to the `UiNode` JSON of `ui-protocol.ts`. Every node goes through
 * [SightPolicy.redactPassword] first, so a password field carries no text, value or description.
 */
class UiTreeMapper(private val policy: SightPolicy, private val handles: HandleRegistry = HandleRegistry()) {
    private var budget = 0

    fun map(root: SourceNode): JSONObject { budget = MAX_NODES; return node(root, 0) }

    private fun node(src: SourceNode, depth: Int): JSONObject {
        budget--
        val role = UiRole.of(src)
        val safe = policy.redactPassword(
            SightNode(role, src.text, src.text, src.description, src.isPassword),
        )
        val secure = safe.isPassword
        val isField = role == "textField"
        val title = if (secure) null else if (isField) src.description else (src.text ?: src.description)
        val value = if (secure || !isField) null else src.text
        val b = src.bounds
        val children = JSONArray()
        if (depth < MAX_DEPTH) for (child in src.children) {
            if (budget <= 0) break
            children.put(node(child, depth + 1))
        }
        return JSONObject().apply {
            put("handle", handles.handleFor(src))
            put("role", if (secure) "secureField" else role)
            put("title", title ?: JSONObject.NULL)
            put("value", value ?: JSONObject.NULL)
            put("frame", JSONObject().put("x", b.left.toInt()).put("y", b.top.toInt())
                .put("width", b.width.toInt()).put("height", b.height.toInt()))
            put("enabled", src.isEnabled)
            put("focused", src.isFocused)
            put("secure", secure)
            put("children", children)
        }
    }

    companion object { const val MAX_DEPTH = 12; const val MAX_NODES = 600 }
}
