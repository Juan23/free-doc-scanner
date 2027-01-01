package com.juan23.freedocscanner.storage

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.io.IOException
import java.util.Date
import java.util.GregorianCalendar

private fun pad(n: Int) = n.toString().padStart(2, '0')

private class LocalTime(date: Date) {
    // Calendar.getInstance can return a Buddhist or Japanese calendar in some locales.
    private val calendar = GregorianCalendar().apply { time = date }
    val year = calendar.get(GregorianCalendar.YEAR)
    val month = calendar.get(GregorianCalendar.MONTH)
    val day = calendar.get(GregorianCalendar.DAY_OF_MONTH)
    val hour = calendar.get(GregorianCalendar.HOUR_OF_DAY)
    val minute = calendar.get(GregorianCalendar.MINUTE)
}

/** "Scan 2026-11-03 19.42": base name for the PDF and the JPEG pages. */
fun scanName(date: Date = Date()): String = with(LocalTime(date)) {
    "Scan $year-${pad(month + 1)}-${pad(day)} ${pad(hour)}.${pad(minute)}"
}

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** The name shown on screen: a short date until the user names the scan. Files keep `scan.name`. */
fun scanTitle(scan: Scan, now: Date = Date()): String {
    val date = Date(scan.id.toLong())
    if (scan.name != scanName(date)) return scan.name
    return with(LocalTime(date)) {
        val shownYear = if (year == LocalTime(now).year) "" else " $year"
        "$day ${MONTHS[month]}$shownYear, ${pad(hour)}:${pad(minute)}"
    }
}

/** A scan kept in the app's storage. `pages` are the page JPEGs, in order. */
data class Scan(val id: String, val name: String, val pages: List<File>)

// Android's \d also matches digits of other scripts, so every pattern spells out 0-9.
private val SCAN_ID = Regex("""[0-9]+""")
private val PAGE = Regex("""p([0-9]+)\.jpg""")
// Without a rotation marker, only a replacement whose target is gone is known to be complete.
private val REPLACEMENT = Regex("""([po][0-9]+\.jpg)\.tmp""")
private val PART = Regex("""[po][0-9]+\.jpg\.part""")
private val PAGE_FILES = Regex("""[po]([0-9]+)\.jpg(?:\.(?:tmp|part|rotate))?|f([0-9]+)\.json""")
private val ROTATION = Regex("""(p([0-9]+)\.jpg)\.rotate""")
private val LAYOUT = Regex("""pages-([0-9]+)\.json""")
// A draft's pages carry a prefix before p<N>.jpg, so this pattern matches only the end of the name.
private val PAGE_SUFFIX = Regex("""p([0-9]+)\.jpg$""")

private fun scansFolder(documents: File) = File(documents, "scans")

fun scanFolder(documents: File, id: String) = File(scansFolder(documents), id)

private fun pageNumber(name: String): Int? =
    PAGE_FILES.matchEntire(name)?.let { match -> match.groupValues.drop(1).first { it.isNotEmpty() }.toInt() }

private fun removeDeletedPages(entries: List<File>, removed: Set<Int>) {
    for (entry in entries) if (entry.isFile && pageNumber(entry.name) in removed) entry.delete()
}

/** The untouched photo of `page`: the page after upright turning, before any filter. */
fun originalOf(page: File): File = page.resolveSibling(page.name.replace(PAGE_SUFFIX, "o$1.jpg"))

/** Where the filter last given to `page` is recorded. */
fun filterRecordOf(page: File): File = page.resolveSibling(page.name.replace(PAGE_SUFFIX, "f$1.json"))

private fun File.withSuffix(suffix: String) = resolveSibling(name + suffix)

internal fun replacementOf(file: File) = file.withSuffix(".tmp")

internal fun partOf(file: File) = file.withSuffix(".part")

internal fun rotationMarker(page: File) = page.withSuffix(".rotate")

/** Completes a paired rotation whose two temporary files were fully written. */
fun recoverPageRotation(page: File) {
    val marker = rotationMarker(page)
    if (!marker.isFile) return
    for (target in listOf(originalOf(page), page)) {
        val staged = replacementOf(target)
        if (staged.isFile) {
            // An interrupted copy from an older build can leave a partial destination beside the complete source.
            publishPageReplacement(staged, target)
        } else if (!target.isFile) {
            throw IOException("missing rotation file")
        }
    }
    marker.remove()
}

/** The untouched photo of `page` when one is stored, else the page itself. */
fun heldPhoto(page: File): File = originalOf(page).takeIf { it.isFile } ?: page

/** Creates the untouched original only if absent. Returns true if it creates the copy. */
fun keepOriginal(page: File): Boolean {
    recoverPageRotation(page)
    val original = originalOf(page)
    if (original == page || original.isFile) return false
    copyNewPage(page, original)
    return true
}

/** Publishes a first copy only after the full file has been written. */
fun copyNewPage(from: File, to: File) {
    val part = partOf(to)
    from.copyTo(part, overwrite = true)
    part.publishAs(to.name)
}

internal fun publishPageReplacement(staged: File, destination: File) {
    // A failed rename leaves the complete .tmp for recovery if the old file is gone.
    if (destination.isFile) destination.remove()
    staged.publishAs(destination.name)
}

/** Copies `from` over the page `to`, as a page write, so a crash mid-copy can't leave a broken page. */
fun copyPage(from: File, to: File, beforeMove: () -> Unit = {}) {
    val staged = replacementOf(to)
    from.copyTo(staged, overwrite = true)
    beforeMove()
    publishPageReplacement(staged, to)
}

/** Replaces `page` with an encoded JPEG. Swapping in a finished file means a crash mid-write can't leave a broken page. */
fun replacePage(page: File, jpeg: ByteArray, beforeMove: () -> Unit = {}) {
    if (jpeg.isEmpty()) throw IOException("could not encode page")
    val staged = replacementOf(page)
    staged.writeBytes(jpeg)
    beforeMove()
    publishPageReplacement(staged, page)
}

private class StoredPage(val n: Int, val file: File)

/** The folder's page files, including finished replacements recovered after interruption. */
private fun pagesIn(entries: List<File>, hidden: Set<Int>): MutableList<StoredPage> {
    val names = entries.mapTo(mutableSetOf()) { it.name }
    val pages = mutableListOf<StoredPage>()
    for (entry in entries) {
        if (!entry.isFile || pageNumber(entry.name) in hidden) continue
        if (PART.matches(entry.name)) {
            entry.delete()
            continue
        }
        var file = entry
        val target = REPLACEMENT.matchEntire(entry.name)?.groupValues?.get(1)
        if (target != null) {
            if (target in names) {
                entry.delete()
            } else {
                // The app died mid-move, after the old file was deleted, so the replacement is whole.
                val restored = entry.resolveSibling(target)
                if (entry.renameTo(restored)) file = restored
            }
        }
        PAGE.matchEntire(file.name)?.let { pages += StoredPage(it.groupValues[1].toInt(), file) }
    }
    return pages
}

const val MAX_SCAN_NAME_LENGTH = 56

private fun parseName(text: String): String? {
    // JSONTokener also returns an unquoted word as a string, which JSON.parse rejects.
    if (!text.trimStart().startsWith('"')) return null
    return (JSONTokener(text).nextValue() as? String)?.takeIf { it.isNotBlank() }
}

private fun readScanName(dir: File): String {
    // An interrupted rename can leave the last published name in the backup.
    val source = File(dir, "name.json").takeIf { it.isFile } ?: File(dir, "name.previous.json")
    val name = try {
        if (source.isFile) parseName(source.readText()) else null
    } catch (_: IOException) {
        null
    } catch (_: JSONException) {
        null
    }
    return name ?: scanName(Date(dir.name.toLong()))
}

/** Saves the display name beside the pages. Blank restores the timestamp. */
fun renameScan(documents: File, scan: Scan, value: String): String {
    val dir = scanFolder(documents, scan.id)
    var name = value.trim().take(MAX_SCAN_NAME_LENGTH)
    if (name.lastOrNull()?.isHighSurrogate() == true) name = name.dropLast(1)
    name = name.trimEnd()
    val staged = File(dir, "name.json.tmp")
    val current = File(dir, "name.json")
    staged.writeText(JSONObject.quote(name))
    if (current.isFile && !current.renameTo(File(dir, "name.previous.json"))) throw IOException("Could not keep the previous name")
    staged.publishAs(current.name)
    return name.ifEmpty { scanName(Date(scan.id.toLong())) }
}

private class PageLayout(val order: List<Int>, val removed: List<Int>)

private fun JSONArray.toInts() = List(length()) { getInt(it) }

private fun readLayout(revisions: List<File>): PageLayout {
    for (file in revisions) {
        val text = file.readText()
        val json = try {
            JSONObject(text)
        } catch (_: JSONException) {
            // On older Android versions a rename can copy the file, leaving an incomplete revision.
            continue
        }
        return PageLayout(json.getJSONArray("order").toInts(), json.getJSONArray("removed").toInts())
    }
    return PageLayout(emptyList(), emptyList())
}

private fun revisionNumber(file: File): Int = LAYOUT.matchEntire(file.name)!!.groupValues[1].toInt()

private class ScanContents(
    val entries: List<File>,
    val pages: MutableList<StoredPage>,
    val removed: MutableSet<Int>,
    val pending: Set<Int>,
    val revisions: List<File>,
)

private fun scanContents(dir: File): ScanContents {
    var entries = dir.entries()
    val revisions = entries.filter { it.isFile && LAYOUT.matches(it.name) }.sortedByDescending(::revisionNumber)
    val layout = readLayout(revisions)
    val removed = layout.removed.toMutableSet()
    removeDeletedPages(entries, removed)
    val pending = mutableSetOf<Int>()
    var recoveredRotation = false
    for (entry in entries) {
        val (page, number) = ROTATION.matchEntire(entry.name)?.destructured ?: continue
        if (!entry.isFile || number.toInt() in removed) continue
        try {
            recoverPageRotation(File(dir, page))
            recoveredRotation = true
        } catch (_: IOException) {
            // Leave the marker and remaining replacements for another recovery attempt.
            pending += number.toInt()
        }
    }
    if (recoveredRotation) entries = dir.entries()
    val pages = pagesIn(entries, removed + pending)
    val ranks = layout.order.withIndex().associate { (rank, n) -> n to rank }
    // New captures append by their reserved file numbers, including after a partial save.
    pages.sortWith(compareBy({ ranks[it.n] ?: layout.order.size }, { it.n }))
    return ScanContents(entries, pages, removed, pending, revisions)
}

private fun makeScan(dir: File, pages: List<StoredPage>) = Scan(dir.name, readScanName(dir), pages.map { it.file })

fun toScan(dir: File): Scan = makeScan(dir, scanContents(dir).pages)

sealed interface PageEdit {
    data object Delete : PageEdit
    data class MoveTo(val index: Int) : PageEdit
}

/** Changes the visible order while keeping each surviving page in its existing file. */
fun editScanPage(documents: File, id: String, page: File, edit: PageEdit): Scan {
    val dir = scanFolder(documents, id)
    val contents = scanContents(dir)
    val pages = contents.pages
    if (contents.pending.isNotEmpty()) throw IOException("could not recover rotation")
    val index = pages.indexOfFirst { it.file == page }
    if (index < 0) throw IOException("This page is no longer in the scan.")
    when (edit) {
        PageEdit.Delete -> {
            if (pages.size == 1) throw IOException("Use Delete scan to remove the last page.")
            contents.removed += pages.removeAt(index).n
        }
        is PageEdit.MoveTo -> {
            val target = edit.index.coerceIn(0, pages.lastIndex)
            if (target == index) return makeScan(dir, pages)
            pages.add(target, pages.removeAt(index))
        }
    }
    val part = File(dir, "pages.part")
    // Android's JSONObject writes a plain list as a quoted string, so each list needs a JSONArray.
    val layout = JSONObject().put("order", JSONArray(pages.map { it.n })).put("removed", JSONArray(contents.removed))
    part.writeText(layout.toString())
    // Publish the complete layout before removing any files the previous revision still needs.
    part.publishAs("pages-${(contents.revisions.firstOrNull()?.let(::revisionNumber) ?: 0) + 1}.json")
    for (revision in contents.revisions) revision.delete()
    removeDeletedPages(contents.entries, contents.removed)
    return makeScan(dir, pages)
}

private fun readHistoryFolder(dir: File, onPendingRotation: () -> Unit): Scan? = try {
    val contents = scanContents(dir)
    if (contents.pending.isNotEmpty()) onPendingRotation()
    if (contents.pages.isEmpty()) null else makeScan(dir, contents.pages)
} catch (_: Exception) {
    null
}

private const val HISTORY_BATCH_SIZE = 6

/** Reads history newest first. Each batch reads its folders only when it is asked for. */
fun listScanBatches(documents: File, onPendingRotation: () -> Unit = {}): Sequence<List<Scan>> {
    val dir = scansFolder(documents)
    if (!dir.isDirectory) return emptySequence()
    return dir.entries()
        .filter { it.isDirectory && SCAN_ID.matches(it.name) }
        .sortedByDescending { it.name.toBigInteger() }
        .chunked(HISTORY_BATCH_SIZE)
        .asSequence()
        .map { folders -> folders.mapNotNull { readHistoryFolder(it, onPendingRotation) } }
}

/** All kept scans, newest first. */
fun listScans(documents: File, onPendingRotation: () -> Unit = {}): List<Scan> =
    listScanBatches(documents, onPendingRotation).flatten().toList()

fun readHistoryScan(documents: File, id: String): Scan? = readHistoryFolder(scanFolder(documents, id)) {}

fun scanExists(documents: File, id: String): Boolean = SCAN_ID.matches(id) && scanFolder(documents, id).isDirectory

fun nextScanId(documents: File): String {
    scansFolder(documents).createFolder()
    var id = System.currentTimeMillis()
    while (scanFolder(documents, id.toString()).exists()) id++
    return id.toString()
}

fun nextPageNumber(documents: File, id: String): Int {
    val contents = scanContents(scanFolder(documents, id))
    return ((contents.removed + contents.pending + contents.pages.map { it.n }).maxOrNull() ?: 0) + 1
}

/** Removes a scan and its pages from app storage. Files already saved elsewhere stay. Errors reach the caller. */
fun deleteScan(documents: File, scan: Scan) {
    val dir = scanFolder(documents, scan.id)
    if (dir.isDirectory) dir.remove()
}
