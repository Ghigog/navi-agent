package com.navi.android.sight

import org.junit.Assert.*
import org.junit.Test

/** Mirrors test/activity.test.ts. */
class ActivityDebounceTest {
    private val ms = 3_000L
    private val code = AppInfo("com.microsoft.VSCode", "Code")
    private val slack = AppInfo("com.tinyspeck.slack", "Slack")
    private val league = AppInfo("com.riotgames.LeagueofLegends", "League of Legends")
    private fun baseline() = ActivityDebounce.sample(ActivityDebounceState(), code, 0, ms).state

    @Test fun firstSampleIsSilentBaseline() {
        val r = ActivityDebounce.sample(ActivityDebounceState(), code, 0, ms)
        assertNull(r.event)
        assertEquals(ActivityDebounceState(code.bundleId, null), r.state)
    }

    @Test fun nullSampleLeavesStateUntouched() {
        val s = ActivityDebounceState(code.bundleId, ActivityDebounceState.Pending(slack, 1000))
        assertEquals(SampleResult(s, null), ActivityDebounce.sample(s, null, 2000, ms))
    }

    @Test fun confirmedAppClearsStaleCandidate() {
        val s = ActivityDebounceState(code.bundleId, ActivityDebounceState.Pending(slack, 1000))
        val r = ActivityDebounce.sample(s, code, 1500, ms)
        assertNull(r.event)
        assertEquals(ActivityDebounceState(code.bundleId, null), r.state)
    }

    @Test fun genuineSwitchEmitsOnceAfterDebounce() {
        var s = baseline()
        var r = ActivityDebounce.sample(s, slack, 1000, ms); assertNull(r.event); s = r.state
        r = ActivityDebounce.sample(s, slack, 1000 + ms - 1, ms); assertNull(r.event); s = r.state
        r = ActivityDebounce.sample(s, slack, 1000 + ms, ms)
        assertEquals(ActivityEvent(slack, 1000 + ms), r.event)
        assertEquals(ActivityDebounceState(slack.bundleId, null), r.state)
    }

    @Test fun rapidSwitchingEmitsNothing() {
        var s = baseline()
        var event: ActivityEvent? = null
        for ((app, t) in listOf(slack to 500L, code to 1000L, slack to 1500L, code to 2000L, slack to 2500L)) {
            val r = ActivityDebounce.sample(s, app, t, ms); s = r.state; event = r.event
        }
        assertNull(event)
        assertEquals(ActivityDebounceState(code.bundleId, ActivityDebounceState.Pending(slack, 2500)), s)
    }

    @Test fun thirdAppRestartsTheWindow() {
        var s = baseline()
        s = ActivityDebounce.sample(s, slack, 1000, ms).state
        val r = ActivityDebounce.sample(s, league, 1000 + ms - 1, ms)
        assertNull(r.event)
        assertEquals(ActivityDebounceState.Pending(league, 1000 + ms - 1), r.state.pending)
    }
}
