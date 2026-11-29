package com.navi.android.core

/** Where the link got to, so a new connection resumes instead of replaying everything. */
data class ResumePoint(val lastSeq: Long, val epoch: String)

interface ResumeStore {
    fun load(): ResumePoint?
    fun save(point: ResumePoint)
}

class PrefsResumeStore(private val prefs: android.content.SharedPreferences) : ResumeStore {
    override fun load(): ResumePoint? {
        val epoch = prefs.getString("epoch", null) ?: return null
        return ResumePoint(prefs.getLong("lastSeq", 0), epoch)
    }

    override fun save(point: ResumePoint) {
        prefs.edit().putLong("lastSeq", point.lastSeq).putString("epoch", point.epoch).apply()
    }
}
