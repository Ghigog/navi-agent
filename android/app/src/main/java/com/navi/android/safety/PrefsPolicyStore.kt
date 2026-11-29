package com.navi.android.safety

import android.content.Context
import android.content.SharedPreferences

class PrefsPolicyStore(private val prefs: SharedPreferences) : PolicyStore {
    override fun getBoolean(key: String, default: Boolean) = prefs.getBoolean(key, default)
    override fun putBoolean(key: String, value: Boolean) = prefs.edit().putBoolean(key, value).apply()
    override fun getStrings(key: String): Set<String> = prefs.getStringSet(key, emptySet())?.toSet() ?: emptySet()
    override fun putStrings(key: String, value: Set<String>) = prefs.edit().putStringSet(key, value).apply()

    companion object {
        fun of(context: Context) = PrefsPolicyStore(context.getSharedPreferences("navi_sight", Context.MODE_PRIVATE))
    }
}
