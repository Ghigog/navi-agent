package com.navi.android.safety

import android.content.Context
import com.navi.android.R

object DefaultDenyList {
    fun load(context: Context): Set<String> =
        context.resources.getStringArray(R.array.default_deny_list).map { it.trim().lowercase() }.toSet()
}
