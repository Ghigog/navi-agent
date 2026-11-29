package com.navi.android.sight

/** The foreground app as the OS reports it: package name and label. */
data class AppInfo(val bundleId: String, val name: String)

data class ActivityEvent(val app: AppInfo, val at: Long)

data class ActivityDebounceState(val confirmed: String? = null, val pending: Pending? = null) {
    data class Pending(val app: AppInfo, val since: Long)
}

data class SampleResult(val state: ActivityDebounceState, val event: ActivityEvent?)

/**
 * Port of `src/shared/activity.ts`: pure, no clock. The first sample is a silent baseline; a
 * different app has to hold for [debounceMs] before it counts; null means undetermined.
 */
object ActivityDebounce {
    const val DEFAULT_DEBOUNCE_MS = 3_000L

    fun sample(state: ActivityDebounceState, app: AppInfo?, now: Long, debounceMs: Long): SampleResult {
        if (app == null) return SampleResult(state, null)
        val confirmed = state.confirmed
            ?: return SampleResult(ActivityDebounceState(app.bundleId, null), null)
        if (app.bundleId == confirmed) return SampleResult(ActivityDebounceState(confirmed, null), null)
        val pending = state.pending
        if (pending == null || pending.app.bundleId != app.bundleId) {
            return SampleResult(ActivityDebounceState(confirmed, ActivityDebounceState.Pending(app, now)), null)
        }
        if (now - pending.since < debounceMs) return SampleResult(state, null)
        return SampleResult(ActivityDebounceState(app.bundleId, null), ActivityEvent(app, now))
    }
}
