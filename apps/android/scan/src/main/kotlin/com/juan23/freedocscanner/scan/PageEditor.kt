package com.juan23.freedocscanner.scan

import java.io.File

/** Changes stored pages. A filter starts from the untouched photo, so filters never add up. Calls block. */
internal class PageEditor(private val engine: ScanEngine<*>) {
    /** Returns false when the page already has [filter]. A failure leaves the page as it was. */
    fun applyFilter(page: File, filter: Filter): Boolean {
        if (PageFiles.filterOf(page) == filter && PageFiles.originalOf(page) != null) return false
        val original = PageFiles.keepOriginal(page)
        PageFiles.replace(page, filter) { staged ->
            if (filter.kind == FilterKind.ORIGINAL) original.copyTo(staged, overwrite = true)
            else engine.clean(original, filter, staged)
        }
        return true
    }

    /** Turns the page and its original a quarter turn clockwise, or finishes a turn that was interrupted. */
    fun rotate(page: File, turns: Turns) {
        if (PageFiles.finishRotation(page)) return
        turns.next(page) { start, count ->
            val turnedPage = turned(start.page, count)
            val turnedOriginal =
                if (start.original contentEquals start.page) turnedPage else start.original?.let { turned(it, count) }
            PageFiles.replaceTurned(page, turnedPage, turnedOriginal)
            PageJpegs(turnedPage, turnedOriginal)
        }
    }

    private fun turned(jpeg: ByteArray, count: Int) = if (count == 0) jpeg else engine.turn(jpeg, count)
}

internal class PageJpegs(val page: ByteArray, val original: ByteArray?) {
    /** Stands for the bytes, which are too large to keep for a comparison. */
    val fingerprint: List<Int?> get() = listOf(page.contentHashCode(), original?.contentHashCode())
}

/**
 * Turns in a row of one page. Each starts from the first JPEG, so they lose quality once and four restore it.
 * After any other change of the page, the next turn starts from the changed page.
 */
class Turns {
    private class Row(val page: File, val start: PageJpegs, val count: Int, val published: List<Int?>)

    private var row: Row? = null

    /** [publish] returns what it wrote. */
    internal fun next(page: File, publish: (start: PageJpegs, count: Int) -> PageJpegs) {
        val stored = PageJpegs(page.readBytes(), PageFiles.originalOf(page)?.readBytes())
        val current = row?.takeIf { it.page == page && it.published == stored.fingerprint }
        val start = current?.start ?: stored
        val count = ((current?.count ?: 0) + 1) % FULL_CIRCLE
        row = Row(page, start, count, publish(start, count).fingerprint)
    }

    private companion object {
        const val FULL_CIRCLE = 4
    }
}
