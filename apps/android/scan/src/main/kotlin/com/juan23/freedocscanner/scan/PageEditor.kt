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
        if (PageFiles.finishRotation(page)) {
            turns.clear()
            return
        }
        turns.next(page) { pageStart, originalStart, count ->
            val turnedPage = turned(pageStart, count)
            val turnedOriginal =
                if (originalStart contentEquals pageStart) turnedPage else originalStart?.let { turned(it, count) }
            PageFiles.replaceTurned(page, turnedPage, turnedOriginal)
        }
    }

    private fun turned(jpeg: ByteArray, count: Int) = if (count == 0) jpeg else engine.turn(jpeg, count)
}

/**
 * Turns in a row of one page. Each starts from the first JPEG, so they lose quality once and four restore it.
 * Use a new one after any other change of the page.
 */
class Turns {
    private class Start(val page: File, val pageJpeg: ByteArray, val originalJpeg: ByteArray?)

    private var start: Start? = null
    private var count = 0

    internal fun next(page: File, publish: (page: ByteArray, original: ByteArray?, count: Int) -> Unit) {
        val from = start?.takeIf { it.page == page }
            ?: Start(page, page.readBytes(), PageFiles.originalOf(page)?.readBytes())
        val next = if (from === start) (count + 1) % FULL_CIRCLE else 1
        publish(from.pageJpeg, from.originalJpeg, next)
        start = from
        count = next
    }

    internal fun clear() {
        start = null
    }

    private companion object {
        const val FULL_CIRCLE = 4
    }
}
