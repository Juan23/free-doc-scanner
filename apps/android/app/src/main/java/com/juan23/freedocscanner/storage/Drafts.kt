package com.juan23.freedocscanner.storage

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

data class Corner(val x: Double, val y: Double)

data class DraftPage(val shot: File, val corners: List<Corner>, val output: File)

data class Draft(
    var revision: Int,
    val scanId: String,
    val first: Int,
    /** Null in drafts from older app versions. */
    val firstPosition: Int?,
    val added: Boolean,
    var pages: List<DraftPage>,
    val filter: Filter,
    var finalizing: Boolean = false,
)

/** Straightens the photo at `shot` to `corners` and writes the page JPEG to `dest`. */
typealias CropPhoto = (shot: File, corners: List<Corner>, dest: File) -> Unit

interface ReviewedPhoto {
    fun crop(corners: List<Corner>, dest: File)
    fun dispose()
}

private const val SHOT_SUFFIX = "-shot.jpg"
private val MANIFEST = Regex("""([0-9]+)\.json""")

private fun draftFolder(documents: File) = File(documents, "capture-draft")

private fun pruneDraft(documents: File, draft: Draft) {
    // An accepted page's crop, original and filter record share its shot's name without the suffix.
    val retained = draft.pages.map { it.shot.name.removeSuffix(SHOT_SUFFIX) }
    for (file in draftFolder(documents).listFiles().orEmpty()) {
        if (file.name != "${draft.revision}.json" && retained.none(file.name::startsWith)) file.delete()
    }
}

// The Expo app stores file:// URIs and reads back only the file name.
private fun fileUri(file: File) = "file://${file.path}"

private fun draftToJson(draft: Draft): JSONObject {
    val pages = draft.pages.map { page ->
        JSONObject()
            .put("shot", fileUri(page.shot))
            .put("corners", JSONArray(page.corners.map { JSONObject().put("x", it.x).put("y", it.y) }))
            .put("output", fileUri(page.output))
    }
    val json = JSONObject()
        .put("revision", draft.revision)
        .put("scanId", draft.scanId)
        .put("first", draft.first)
        .put("added", draft.added)
        .put("pages", JSONArray(pages))
        .put("filter", filterToJson(draft.filter))
        .put("finalizing", draft.finalizing)
    if (draft.firstPosition != null) json.put("firstPosition", draft.firstPosition)
    return json
}

private fun JSONArray.toObjects() = List(length()) { getJSONObject(it) }

private fun draftFromJson(json: JSONObject, dir: File): Draft {
    // The app's folder can move, for example to another Android user, so saved absolute paths go stale.
    fun here(uri: String) = File(dir, uri.substringAfterLast('/'))
    return Draft(
        revision = json.getInt("revision"),
        scanId = json.getString("scanId"),
        first = json.getInt("first"),
        firstPosition = if (json.has("firstPosition")) json.getInt("firstPosition") else null,
        added = json.getBoolean("added"),
        pages = json.getJSONArray("pages").toObjects().map { page ->
            DraftPage(
                shot = here(page.getString("shot")),
                corners = page.getJSONArray("corners").toObjects().map { Corner(it.getDouble("x"), it.getDouble("y")) },
                output = here(page.getString("output")),
            )
        },
        filter = json.optJSONObject("filter")?.let(::filterFromJson) ?: NORMAL,
        finalizing = json.optBoolean("finalizing", false),
    )
}

// Publish the new manifest before removing obsolete files so an interrupted write leaves the old draft usable.
private fun storeDraft(documents: File, draft: Draft) {
    val dir = draftFolder(documents)
    dir.createFolder()
    val revision = draft.revision + 1
    val part = File(dir, "$revision.part")
    part.writeText(draftToJson(draft.copy(revision = revision)).toString())
    part.publishAs("$revision.json")
    draft.revision = revision
    pruneDraft(documents, draft)
}

/** Throws when a saved draft cannot be read. Only an explicit discard may replace it. */
fun readDraft(documents: File): Draft? {
    val dir = draftFolder(documents)
    try {
        if (!dir.isDirectory) return null
        val records = dir.entries()
            .mapNotNull { file -> MANIFEST.matchEntire(file.name)?.let { file to it.groupValues[1].toInt() } }
            .sortedByDescending { (_, revision) -> revision }
        for ((record) in records) {
            // An older revision can omit accepted pages, so stop if a newer record cannot be read.
            val draft = draftFromJson(JSONObject(record.readText()), dir)
            if (draft.pages.isNotEmpty()) {
                pruneDraft(documents, draft)
                return draft
            }
        }
        return null
    } catch (error: Exception) {
        throw IOException("Could not read saved draft", error)
    }
}

fun discardDraft(documents: File) {
    val dir = draftFolder(documents)
    if (dir.isDirectory) dir.remove()
}

fun newDraft(documents: File, scan: Scan? = null): Draft {
    if (readDraft(documents) != null) throw IOException("Resume or discard the saved draft first.")
    // Clear any files left by an interrupted first acceptance.
    discardDraft(documents)
    return Draft(
        revision = 0,
        scanId = scan?.id ?: nextScanId(documents),
        first = if (scan != null) nextPageNumber(documents, scan.id) else 1,
        firstPosition = (scan?.pages?.size ?: 0) + 1,
        added = scan != null,
        pages = emptyList(),
        filter = defaultFilter(documents),
    )
}

fun draftPagePosition(draft: Draft, index: Int): Int = (draft.firstPosition ?: draft.first) + index

fun acceptPage(documents: File, draft: Draft, photo: File, corners: List<Corner>, replace: Int? = null): DraftPage {
    if (draft.finalizing) throw IOException("Finish saving this draft before changing pages.")
    val name = "${draft.revision + 1}-${System.currentTimeMillis()}"
    val dir = draftFolder(documents)
    dir.createFolder()
    val page = DraftPage(File(dir, "$name$SHOT_SUFFIX"), corners, File(dir, "$name-p1.jpg"))
    val pages = draft.pages.toMutableList()
    if (replace == null) pages += page else pages[replace] = page
    val next = draft.copy(pages = pages)
    try {
        photo.copyTo(page.shot)
        storeDraft(documents, next)
    } catch (error: Exception) {
        pruneDraft(documents, draft)
        throw error
    }
    draft.revision = next.revision
    draft.pages = next.pages
    return page
}

/** Crops accepted pages one at a time. `start`, `retry` and `pause` block, so call them off the main thread. */
class DraftQueue(
    private val draft: Draft,
    private val crop: CropPhoto,
    private val draw: DrawFilter,
    private val changed: () -> Unit,
) {
    private val running = Any()
    @Volatile private var paused = false
    private var reviewed: Pair<DraftPage, ReviewedPhoto>? = null
    private val pending = draft.pages.filterNotTo(linkedSetOf()) { it.output.isFile }
    private val failed = linkedSetOf<DraftPage>()

    fun start() {
        paused = false
        synchronized(running) {
            while (!paused) process(synchronized(this) { pending.firstOrNull() } ?: break)
        }
    }

    private fun process(page: DraftPage) {
        val photo = takeReviewed(page)
        try {
            val part = partOf(page.output)
            if (photo != null) photo.crop(page.corners, part) else crop(page.shot, page.corners, part)
            part.publishAs(page.output.name)
            // Finish scan filters any page this misses.
            if (!paused) cleanPages(listOf(page.output), draft.filter, draw)
        } catch (_: Exception) {
            synchronized(this) { failed += page }
        } finally {
            photo?.dispose()
            synchronized(this) { pending -= page }
            changed()
        }
    }

    @Synchronized
    private fun takeReviewed(page: DraftPage): ReviewedPhoto? {
        val (reviewedPage, photo) = reviewed ?: return null
        if (reviewedPage != page) return null
        reviewed = null
        return photo
    }

    fun pause() {
        paused = true
        synchronized(this) {
            reviewed?.second?.dispose()
            reviewed = null
        }
        // Wait for the page in progress.
        synchronized(running) {}
    }

    @Synchronized
    fun enqueue(page: DraftPage, photo: ReviewedPhoto) {
        pending.retainAll(draft.pages)
        failed.retainAll(draft.pages)
        // The reviewed bitmap is the only full-size source in memory, so process it first.
        val backlog = pending.toList()
        pending.clear()
        pending += page
        pending += backlog
        reviewed = page to photo
    }

    @Synchronized
    fun pending(): Int = pending.size

    fun retry() {
        synchronized(this) {
            pending += failed
            failed.clear()
        }
        start()
    }

    @Synchronized
    fun failed(): List<Int> = draft.pages.indices.filter { draft.pages[it] in failed }.map { draftPagePosition(draft, it) }
}

fun pageFailure(action: String, numbers: List<Int>): String {
    if (numbers.isEmpty()) return ""
    return "Could not $action ${if (numbers.size == 1) "page" else "pages"} ${numbers.joinToString(", ")}."
}

private fun publishDraftPage(output: File, dest: File) {
    // A discarded save can leave its original under this page number.
    val destOriginal = originalOf(dest)
    if (destOriginal.isFile) destOriginal.remove()
    // The original goes first: a retry would otherwise keep the filtered page as the untouched one.
    val original = originalOf(output)
    if (original.isFile) copyNewPage(original, destOriginal)
    copyNewPage(output, dest)
    val record = filterRecordOf(output)
    if (record.isFile) record.copyTo(filterRecordOf(dest), overwrite = true)
}

/** Stable destination numbers and retained sources make every interrupted copy or filter retryable. */
fun finishDraft(documents: File, draft: Draft, draw: DrawFilter, progress: (n: Int, total: Int) -> Unit = { _, _ -> }): Scan {
    val dir = scanFolder(documents, draft.scanId)
    if (draft.added && !dir.isDirectory) throw IOException("The scan you were adding to was deleted.")
    if (!draft.finalizing) {
        val next = draft.copy(finalizing = true)
        storeDraft(documents, next)
        draft.revision = next.revision
        draft.finalizing = true
    }
    dir.createFolder()
    val failedCopies = mutableListOf<Int>()
    val failedFilters = mutableListOf<Int>()
    for ((i, page) in draft.pages.withIndex()) {
        progress(i + 1, draft.pages.size)
        val position = draftPagePosition(draft, i)
        val dest = File(dir, "p${draft.first + i}.jpg")
        try {
            if (!dest.isFile) publishDraftPage(page.output, dest)
        } catch (_: IOException) {
            failedCopies += position
            continue
        }
        if (cleanPages(listOf(dest), draft.filter, draw) > 0) failedFilters += position
    }
    val errors = listOf(pageFailure("save", failedCopies), pageFailure("filter", failedFilters)).filter { it.isNotEmpty() }
    if (errors.isNotEmpty()) throw IOException("${errors.joinToString(" ")} Tap Finish scan to retry.")
    val scan = toScan(dir)
    if (scan.pages.isEmpty()) throw IOException("Could not read saved scan. Tap Finish scan to retry.")
    discardDraft(documents)
    return scan
}
