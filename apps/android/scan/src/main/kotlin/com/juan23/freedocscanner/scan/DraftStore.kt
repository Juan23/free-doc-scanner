package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

class UnreadableDraftException(cause: Exception) : Exception("Could not read the unfinished scan", cause)

/** Keeps one unfinished scan, in the format of the old app. [filesFolder] is the app's files folder. */
class DraftStore(filesFolder: File) {
    private val folder = File(filesFolder, "capture-draft")
    private val discarded = File(filesFolder, "capture-draft.discarded")

    fun read(): Draft? {
        val draft = try {
            // An older record can lack accepted pages, so an unreadable newest one stops here.
            val newest = files().mapNotNull(::revisionOf).maxOrNull() ?: return null
            savedJson.decodeFromString<SavedDraft>(record(newest).readText()).toDraft(folder)
        } catch (error: IOException) {
            throw UnreadableDraftException(error)
        } catch (error: IllegalArgumentException) {
            throw UnreadableDraftException(error)
        }
        return draft.takeIf { it.pages.isNotEmpty() || it.pending != null }
    }

    /** Moves [photo] into the draft as its pending photo. After a failure the photo is back in its old place. */
    fun keepPending(draft: Draft, photo: File, replacing: Int? = null): Draft {
        folder.createFolder()
        val shot = File(folder, newName(draft) + SHOT_SUFFIX)
        photo.syncToDisk()
        photo.publishAs(shot)
        try {
            return save(draft.copy(pending = PendingPhoto(shot, replacing)))
        } catch (error: IOException) {
            if (shot.renameTo(photo)) removeFilesOutside(draft)
            throw error
        }
    }

    /**
     * Adds [photo] to the pages. The pending photo is already in the draft, and any other photo is copied into it.
     * [replacing] is the index of the page that it takes the place of.
     */
    fun accept(draft: Draft, photo: File, corners: Quad, replacing: Int? = null): Draft {
        check(!draft.isSaving) { "The pages cannot change once saving has started" }
        folder.createFolder()
        val isPending = photo == draft.pending?.shot
        val name = if (isPending) photo.name.removeSuffix(SHOT_SUFFIX) else newName(draft)
        val page = DraftPage(File(folder, name + SHOT_SUFFIX), corners, File(folder, "$name-p1.jpg"))
        val pages = draft.pages.toMutableList()
        if (replacing == null) pages.add(page) else pages[replacing] = page
        try {
            if (!isPending) {
                photo.copyTo(page.shot)
                page.shot.syncToDisk()
            }
            return save(draft.copy(pages = pages, pending = if (isPending) null else draft.pending))
        } catch (error: IOException) {
            removeFilesOutside(draft)
            throw error
        }
    }

    fun save(draft: Draft): Draft {
        folder.createFolder()
        val next = draft.copy(revision = draft.revision + 1)
        record(next.revision).publishText(savedJson.encodeToString(SavedDraft(next)))
        removeFilesOutside(next)
        return next
    }

    /** The rename makes the draft disappear in one step. A half-deleted draft would look damaged. */
    fun discard() {
        if (!discarded.deleteRecursively()) throw IOException("Could not delete the discarded scan")
        if (folder.exists()) folder.publishAs(discarded)
        discarded.deleteRecursively()
    }

    /** A page's photo, crop, original and filter record start with the same name. */
    private fun removeFilesOutside(draft: Draft) {
        val kept = (draft.pages.map { it.shot } + listOfNotNull(draft.pending?.shot)).map { it.name.removeSuffix(SHOT_SUFFIX) }
        for (file in files()) {
            if (file.name != record(draft.revision).name && kept.none(file.name::startsWith)) file.delete()
        }
    }

    private fun newName(draft: Draft) = "${draft.revision + 1}-${System.currentTimeMillis()}"

    private fun files(): List<File> {
        if (!folder.exists()) return emptyList()
        return folder.listFiles()?.toList() ?: throw IOException("Could not list the unfinished scan")
    }

    private fun record(revision: Int) = File(folder, "$revision.json")

    private fun revisionOf(file: File): Int? = RECORD_NAME.matchEntire(file.name)?.groupValues?.get(1)?.toIntOrNull()

    private companion object {
        const val SHOT_SUFFIX = "-shot.jpg"
        val RECORD_NAME = Regex("""(\d+)\.json""")
    }
}

@Serializable
private data class SavedPage(val shot: String, val corners: List<Point>, val output: String)

@Serializable
private data class SavedPending(val shot: String, val replacing: Int? = null)

@Serializable
private data class SavedDraft(
    val revision: Int,
    val scanId: String,
    val first: Int,
    /** Older versions of the app omit it. */
    val firstPosition: Int? = null,
    val added: Boolean,
    val pages: List<SavedPage>,
    val filter: Filter,
    @SerialName("finalizing") val isSaving: Boolean = false,
    val pending: SavedPending? = null,
) {
    constructor(draft: Draft) : this(
        revision = draft.revision,
        scanId = draft.scanId,
        first = draft.firstFileNumber,
        firstPosition = draft.firstPosition,
        added = draft.addsToScan,
        pages = draft.pages.map { SavedPage(it.shot.name, it.corners.corners, it.output.name) },
        filter = draft.filter,
        isSaving = draft.isSaving,
        pending = draft.pending?.let { SavedPending(it.shot.name, it.replacing) },
    )

    /** The old app stored full addresses, which a phone transfer can change. */
    fun toDraft(folder: File): Draft {
        fun here(address: String) = File(folder, address.substringAfterLast('/'))
        return Draft(
            revision = revision,
            scanId = scanId,
            firstFileNumber = first,
            firstPosition = firstPosition ?: first,
            addsToScan = added,
            pages = pages.map { DraftPage(here(it.shot), Quad(it.corners), here(it.output)) },
            filter = filter,
            isSaving = isSaving,
            // A rejected photo is deleted without a new record, so that a full phone cannot bring it back.
            pending = pending?.let { PendingPhoto(here(it.shot), it.replacing) }?.takeIf { it.shot.exists() },
        )
    }
}
