package com.navi.android.setup

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** The core address and token, encrypted at rest. Neither is ever logged. */
class Settings(context: Context) {
    private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "navi_secure",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    var address: String
        get() = prefs.getString("address", "") ?: ""
        set(v) = prefs.edit().putString("address", v.trim()).apply()

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(v) = prefs.edit().putString("token", v.trim()).apply()

    /** Stable across launches so core recognises this phone: made once, kept. */
    val installId: String
        get() = prefs.getString("installId", null) ?: "android-" + java.util.UUID.randomUUID().toString().take(8)
            .also { prefs.edit().putString("installId", it).apply() }

    val configured: Boolean get() = address.isNotEmpty() && token.isNotEmpty()

    /** `host:port` or a full ws:// URL, as the URL OkHttp wants. */
    fun coreUrl(): String = if (address.contains("://")) address else "ws://$address"
}
