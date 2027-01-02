package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException

/** Moves the cropped pages of a draft into its scan. Fixed page numbers let a stopped run go again. Calls block. */
internal class DraftPublisher(private val scans: ScanStore, private val editor: PageEditor) {
    sealed interface Result {
        class Published(val scan: Scan) : Result
        class Failed(
            val unsaved: List<DraftPage>,
            val unfiltered: List<DraftPage>,
            val isStorageFull: Boolean,
        ) : Result
    }

    /** False when the scan that the pages were for is gone. */
    fun hasTarget(draft: Draft): Boolean = !draft.addsToScan || scans.folder(draft.scanId).isDirectory

    fun publish(draft: Draft, onPage: (Int) -> Unit): Result {
        val folder = scans.folder(draft.scanId).apply(File::createFolder)
        val unsaved = mutableListOf<DraftPage>()
        val unfiltered = mutableListOf<DraftPage>()
        var isStorageFull = false
        for ((index, page) in draft.pages.withIndex()) {
            onPage(index + 1)
            val saved = File(folder, "p${draft.firstFileNumber + index}.jpg")
            try {
                if (!saved.isFile) copy(page.output, saved)
            } catch (error: IOException) {
                unsaved += page
                isStorageFull = isStorageFull || error.isStorageFull
                continue
            }
            try {
                editor.applyFilter(saved, draft.filter)
            } catch (error: Exception) {
                unfiltered += page
                isStorageFull = isStorageFull || error.isStorageFull
            }
        }
        if (unsaved.isNotEmpty() || unfiltered.isNotEmpty()) return Result.Failed(unsaved, unfiltered, isStorageFull)
        val scan = scans.read(draft.scanId)?.scan?.takeIf { it.pages.isNotEmpty() }
        return Result.Published(scan ?: throw IOException("Could not read the saved scan"))
    }

    private fun copy(page: File, saved: File) {
        // A discarded save can leave its original under this page number.
        PageFiles.originalPath(saved).delete()
        // The original goes first. Otherwise a stopped run would take the filtered page for the original.
        PageFiles.originalOf(page)?.let { PageFiles.copyNew(it, PageFiles.originalPath(saved)) }
        PageFiles.copyNew(page, saved)
        PageFiles.filterOf(page)?.let { writeFilter(PageFiles.recordPath(saved), it) }
    }
}
