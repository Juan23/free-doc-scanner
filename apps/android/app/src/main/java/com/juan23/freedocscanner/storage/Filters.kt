package com.juan23.freedocscanner.storage

import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException

enum class FilterKind(val stored: String) { ORIGINAL("original"), CLEAN("clean"), GRAY("gray") }

/** Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong). */
data class Filter(val kind: FilterKind, val strength: Double)

enum class FilterStatus { CHANGED, UNCHANGED, FAILED }

data class FilterPageResult(val page: File, val status: FilterStatus, val written: Boolean)

/** Draws the filter on the untouched photo and returns the page as a JPEG. */
typealias DrawFilter = (photo: File, filter: Filter) -> ByteArray

internal val NORMAL = Filter(FilterKind.CLEAN, 1.0)
private val ORIGINAL = Filter(FilterKind.ORIGINAL, 1.0)

private fun filterFile(documents: File) = File(documents, "filter")

internal fun filterToJson(filter: Filter): JSONObject =
    JSONObject().put("kind", filter.kind.stored).put("strength", filter.strength)

internal fun filterFromJson(json: JSONObject): Filter? {
    val kind = FilterKind.entries.find { it.stored == json.opt("kind") } ?: return null
    // optDouble would also accept a number stored as text.
    val strength = (json.opt("strength") as? Number)?.toDouble() ?: return null
    return if (strength in 0.0..2.0) Filter(kind, strength) else null
}

private fun readFilter(file: File): Filter? = try {
    if (file.isFile) filterFromJson(JSONObject(file.readText())) else null
} catch (_: IOException) {
    null
} catch (_: JSONException) {
    null
}

/** Honours the old clean-up-off marker when there is no valid saved filter. */
fun defaultFilter(documents: File): Filter {
    readFilter(filterFile(documents))?.let { return it }
    val off = File(documents, "clean-up-off")
    if (!off.isFile) return NORMAL
    try {
        setDefaultFilter(documents, ORIGINAL)
        off.delete()
    } catch (_: IOException) {
        // The marker stays, so the next read tries again.
    }
    return ORIGINAL
}

fun setDefaultFilter(documents: File, filter: Filter) = filterFile(documents).writeText(filterToJson(filter).toString())

/** Returns null when the filter record is missing or unreadable. */
fun pageFilter(page: File): Filter? = readFilter(filterRecordOf(page))

/** The filter every page was last given; null when they differ, any has none, or the list is empty. */
fun sharedFilter(pages: List<File>): Filter? = pages.map(::pageFilter).distinct().singleOrNull()

private fun alreadyAt(page: File, filter: Filter) =
    pageFilter(page) == filter && (filter.kind == FilterKind.ORIGINAL || originalOf(page).isFile)

private fun cleanPage(page: File, filter: Filter, draw: DrawFilter, invalidateRecord: () -> Unit, onWritten: () -> Unit) {
    val createdOriginal = keepOriginal(page)
    val photo = originalOf(page)
    if (filter.kind != FilterKind.ORIGINAL) {
        replacePage(page, draw(photo, filter), invalidateRecord)
        onWritten()
    } else if (!createdOriginal) {
        copyPage(photo, page, invalidateRecord)
        onWritten()
    }
}

/** Filters from each untouched photo and returns the failure count. A failed page may still have been written. */
fun cleanPages(
    pages: List<File>,
    filter: Filter,
    draw: DrawFilter,
    onPage: (page: Int, total: Int) -> Unit = { _, _ -> },
    onResult: (FilterPageResult) -> Unit = {},
): Int {
    var failed = 0
    for ((i, page) in pages.withIndex()) {
        onPage(i + 1, pages.size)
        var status = FilterStatus.UNCHANGED
        var written = false
        try {
            val record = filterRecordOf(page)
            if (record == page) throw IOException("not a stored page")
            if (!alreadyAt(page, filter)) {
                // Delete the old record right before changing the page so a crash cannot leave a stale record behind.
                cleanPage(page, filter, draw, { if (record.isFile) record.remove() }, { written = true })
                record.writeText(filterToJson(filter).toString())
                status = FilterStatus.CHANGED
            }
        } catch (_: Exception) {
            failed++
            status = FilterStatus.FAILED
        }
        onResult(FilterPageResult(page, status, written))
    }
    return failed
}
