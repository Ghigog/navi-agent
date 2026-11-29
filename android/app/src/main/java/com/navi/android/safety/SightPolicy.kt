package com.navi.android.safety

/** Where the policy keeps its state; SharedPreferences in the app, a map in tests. */
interface PolicyStore {
    fun getBoolean(key: String, default: Boolean): Boolean
    fun putBoolean(key: String, value: Boolean)
    fun getStrings(key: String): Set<String>
    fun putStrings(key: String, value: Set<String>)
}

/** What a UI node looks like to the safety rule; readers map their own node type onto it. */
data class SightNode(
    val role: String,
    val text: String? = null,
    val value: String? = null,
    val description: String? = null,
    val isPassword: Boolean = false,
)

/**
 * What Navi may look at. Every reader (accessibility tree, screenshot, activity report) asks
 * [canRead] first. Sight on/off, the hard pause and the owner's deny additions persist, so a pause
 * survives the service restarting. A pause forces sight off until [resume].
 */
class SightPolicy(
    private val store: PolicyStore,
    private val defaultDenied: Set<String>,
) {
    private val listeners = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()

    var sightOn: Boolean
        get() = store.getBoolean(SIGHT, true)
        set(v) { store.putBoolean(SIGHT, v); changed() }

    val paused: Boolean get() = store.getBoolean(PAUSED, false)

    fun pause() { store.putBoolean(PAUSED, true); changed() }

    /** Ends the pause and turns sight back on, as the owner asked by resuming. */
    fun resume() { store.putBoolean(PAUSED, false); store.putBoolean(SIGHT, true); changed() }

    /** Sight is effectively available: on and not paused. */
    val seeing: Boolean get() = sightOn && !paused

    val ownerDenied: Set<String> get() = store.getStrings(DENIED)
    val denied: Set<String> get() = defaultDenied + ownerDenied

    fun deny(pkg: String) {
        val p = pkg.trim().lowercase()
        if (p.isNotEmpty()) { store.putStrings(DENIED, ownerDenied + p); changed() }
    }

    /** Removes an owner addition. Default entries cannot be removed. */
    fun allow(pkg: String) { store.putStrings(DENIED, ownerDenied - pkg.trim().lowercase()); changed() }

    fun canRead(packageName: String?): Boolean =
        seeing && packageName != null && packageName.trim().lowercase() !in denied

    /** A password field is never read: no text, value or description survives. */
    fun redactPassword(node: SightNode): SightNode =
        if (node.isPassword) SightNode(role = "secureField", isPassword = true) else node

    fun onChanged(listener: () -> Unit) { listeners += listener }
    private fun changed() = listeners.forEach { it() }

    private companion object { const val SIGHT = "sight_on"; const val PAUSED = "paused"; const val DENIED = "owner_denied" }
}
