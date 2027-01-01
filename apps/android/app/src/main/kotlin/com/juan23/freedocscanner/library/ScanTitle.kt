package com.juan23.freedocscanner.library

import android.content.Context
import android.text.format.DateUtils
import com.juan23.freedocscanner.scan.Scan

/** The scan's own name, or a short date until the user names it. */
fun scanTitle(context: Context, scan: Scan): String {
    if (scan.hasOwnName) return scan.name
    val dateAndTime = DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH
    return DateUtils.formatDateTime(context, scan.id.toLong(), dateAndTime)
}
