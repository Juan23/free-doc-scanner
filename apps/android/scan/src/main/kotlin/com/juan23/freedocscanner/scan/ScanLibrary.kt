package com.juan23.freedocscanner.scan

import java.io.File
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The saved scans and every change to them outside the camera.
 * Call it on the thread of [scope]. Slow work runs in [worker].
 */
class ScanLibrary(
    private val scope: CoroutineScope,
    private val worker: CoroutineContext,
    engine: ScanEngine<*>,
    private val scans: ScanStore,
    private val drafts: DraftStore,
    private val defaultFilter: DefaultFilter,
    private val gallery: Gallery,
    /** For unfinished exports. The system can empty the cache folder on a full phone, so do not give a folder in it. */
    private val exports: File,
) {
    private val editor = PageEditor(engine)
    private val pdfWriter = PdfWriter(engine)
    private val mutableState = MutableStateFlow(LibraryState())
    val state: StateFlow<LibraryState> = mutableState.asStateFlow()

    private var loading: Job? = null

    /** Shows the newest scans first while older ones load. */
    fun load() {
        loading?.cancel()
        mutableState.update { it.copy(scans = emptyList(), isLoading = true, hasHiddenPages = false) }
        loading = scope.launch {
            attempt(LibraryProblem.ScansNotLoaded) {
                readUnfinished()
                for (id in withContext(worker) { scans.ids() }) {
                    // Reading finishes interrupted writes, so it must not run beside other work on the files.
                    state.first { !it.isBusy && it.capture == null }
                    attempt(LibraryProblem.ScansNotLoaded) { loadScan(id) }
                }
            }
            mutableState.update { it.copy(isLoading = false) }
        }
    }

    private suspend fun loadScan(id: String) {
        val stored = withContext(worker) { scans.read(id) } ?: return
        if (stored.hasHiddenPages) mutableState.update { it.copy(hasHiddenPages = true) }
        if (state.value.scan(id) == null) show(id, stored.scan)
    }

    /** Opens the camera for a new scan, or for more pages of [addingTo]. */
    fun startCapture(addingTo: Scan? = null) = act(LibraryProblem.ScanNotStarted) {
        when (val unfinished = readUnfinished()) {
            null -> {
                val draft = withContext(worker) { newDraft(addingTo) }
                mutableState.update { it.copy(capture = draft) }
            }
            is UnfinishedScan.Ready ->
                if (unfinished.draft.scanId == addingTo?.id) mutableState.update { it.copy(capture = unfinished.draft) }
                else report(LibraryProblem.UnfinishedScanFirst)
            else -> report(LibraryProblem.UnfinishedScanFirst)
        }
    }

    /** Opens the camera for the unfinished scan. */
    fun resume() = act(LibraryProblem.ScanNotStarted) {
        val unfinished = readUnfinished()
        if (unfinished is UnfinishedScan.Ready) mutableState.update { it.copy(capture = unfinished.draft) }
    }

    fun captureEnded(end: CaptureEnd) {
        val left = state.value.capture?.takeIf { end == CaptureEnd.Left }
        mutableState.update { it.copy(capture = null) }
        if (end is CaptureEnd.Saved) show(end.scan.id, end.scan)
        act(LibraryProblem.ScansNotLoaded) {
            readUnfinished()
            // A save that stopped partway can have added pages already.
            left?.let { readAgain(it.scanId) }
        }
    }

    fun discardUnfinished() = act(LibraryProblem.NotDiscarded) {
        val unfinished = state.value.unfinished
        withContext(worker) { drafts.discard() }
        readUnfinished()
        // A save that stopped partway can have added pages already.
        if (unfinished is UnfinishedScan.Ready) readAgain(unfinished.draft.scanId)
    }

    fun rename(scan: Scan, name: String) {
        // The unchanged date would become a fixed name.
        if (name.trim() == scan.name) return
        act(LibraryProblem.NotRenamed) {
            show(scan.id, withContext(worker) { scans.rename(scan.id, name) })
        }
    }

    fun movePage(scan: Scan, page: File, to: Int) {
        if (state.value.isBusy) return
        // The finger has already moved the row, so it must not jump back while the disk works.
        show(scan.id, scan.copy(pages = (scan.pages - page).toMutableList().apply { add(to, page) }))
        changePages(scan, LibraryProblem.PageNotMoved) {
            show(scan.id, withContext(worker) { scans.movePage(scan.id, page, to) })
        }
    }

    /** The last page takes its scan with it. */
    fun deletePage(scan: Scan, page: File) = changePages(scan, LibraryProblem.PageNotDeleted) {
        // The store knows of hidden pages, which must not go with the last page in view.
        val left = withContext(worker) { scans.deletePage(scan.id, page) }
        if (left.pages.isEmpty()) remove(scan) else show(scan.id, left)
    }

    fun delete(scan: Scan) = act(LibraryProblem.ScanNotDeleted) {
        try {
            remove(scan)
        } catch (error: Exception) {
            readAgain(scan.id)
            throw error
        }
    }

    fun applyFilter(scan: Scan, pages: List<File>, filter: Filter) = act(LibraryProblem.PagesNotFiltered(emptyList())) {
        val failed = mutableListOf<Int>()
        var isStorageFull = false
        var changed = 0
        for ((index, page) in pages.withIndex()) {
            show(LibraryActivity.Filtering(index + 1, pages.size))
            try {
                if (withContext(worker) { editor.applyFilter(page, filter) }) {
                    changed++
                    loadPictureAgain(page)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failed += scan.pages.indexOf(page) + 1
                isStorageFull = isStorageFull || error.isStorageFull
            }
        }
        if (pages.size > 1 && changed > 0) notify(Notice.PagesChanged(changed))
        if (failed.isNotEmpty()) report(LibraryProblem.PagesNotFiltered(failed), isStorageFull)
    }

    /** Turns the page a quarter turn clockwise. */
    fun rotate(page: File, turns: Turns) = act(LibraryProblem.PageNotRotated) {
        withContext(worker) { editor.rotate(page, turns) }
        loadPictureAgain(page)
    }

    fun useForNewScans(filter: Filter) = act(LibraryProblem.DefaultFilterNotSaved) {
        withContext(worker) { defaultFilter.save(filter) }
        notify(Notice.DefaultFilterSaved)
    }

    fun savePdf(pages: List<File>, target: PdfTarget) = act(LibraryProblem.PdfNotSaved()) {
        try {
            withContext(worker) {
                try {
                    writePdf(pages, target)
                } catch (error: Exception) {
                    try {
                        target.deleteIfEmpty()
                    } catch (notDeleted: Exception) {
                        error.addSuppressed(notDeleted)
                    }
                    throw error
                }
            }
            notify(Notice.PdfSaved)
        } catch (error: OldPdfNotKept) {
            report(LibraryProblem.PdfNotSaved(error.oldPdf), error.isStorageFull)
        }
    }

    /** The chosen file changes only once the whole PDF is ready. */
    private fun writePdf(pages: List<File>, target: PdfTarget) {
        exports.createFolder()
        val pdf = File.createTempFile("new", null, exports)
        try {
            pdf.outputStream().buffered().use { file ->
                pdfWriter.write(pages, file) { page -> show(LibraryActivity.WritingPdf(page, pages.size)) }
            }
            target.replaceWith(pdf)
        } finally {
            pdf.delete()
        }
    }

    fun saveJpegs(scan: Scan, pages: List<File>) = act(LibraryProblem.JpegsNotSaved(saved = 0, pages)) {
        for ((index, page) in pages.withIndex()) {
            show(LibraryActivity.SavingJpeg(index + 1, pages.size))
            val fileName = "${scan.exportName} p${scan.pages.indexOf(page) + 1}.jpg"
            try {
                withContext(worker) { gallery.add(page, fileName) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                report(LibraryProblem.JpegsNotSaved(saved = index, pages.drop(index)), error.isStorageFull)
                return@act
            }
        }
        notify(Notice.JpegsSaved(pages.size))
    }

    fun dismissProblem() = mutableState.update { it.copy(problem = null) }

    fun dismissNotice() = mutableState.update { it.copy(notice = null) }

    private fun newDraft(addingTo: Scan?): Draft {
        // A first photo that was not accepted can leave files without a record.
        drafts.discard()
        val filter = defaultFilter.read()
        return if (addingTo == null) Draft.forNewScan(scans.newId(), filter)
        else Draft.addingTo(addingTo, scans.nextPageNumber(addingTo.id), filter)
    }

    private suspend fun readUnfinished(): UnfinishedScan? {
        val unfinished = withContext(worker) {
            try {
                drafts.read()?.let { draft ->
                    val hasTarget = !draft.addsToScan || scans.folder(draft.scanId).isDirectory
                    if (hasTarget) UnfinishedScan.Ready(draft) else UnfinishedScan.TargetDeleted
                }
            } catch (_: UnreadableDraftException) {
                UnfinishedScan.Unreadable
            }
        }
        mutableState.update { it.copy(unfinished = unfinished) }
        return unfinished
    }

    /** An unfinished capture writes to page numbers that it reserved, so the scan must keep them. */
    private fun changePages(scan: Scan, problem: LibraryProblem, change: suspend () -> Unit) = act(problem) {
        try {
            val unfinished = readUnfinished()
            if (unfinished is UnfinishedScan.Ready && unfinished.draft.scanId == scan.id) {
                show(scan.id, scan)
                report(LibraryProblem.UnfinishedScanFirst)
            } else {
                change()
            }
        } catch (error: Exception) {
            show(scan.id, scan)
            readAgain(scan.id)
            throw error
        }
    }

    private suspend fun remove(scan: Scan) {
        withContext(worker) { scans.delete(scan.id) }
        show(scan.id, null)
        readUnfinished()
    }

    private suspend fun readAgain(id: String) =
        show(id, withContext(worker) { scans.read(id) }?.scan)

    /** Null takes the scan out of the list. */
    private fun show(id: String, scan: Scan?) = mutableState.update { state ->
        val shown = scan?.takeIf { it.pages.isNotEmpty() }
        state.copy(
            scans = (state.scans.filterNot { it.id == id } + listOfNotNull(shown)).sortedByDescending { it.id.toLong() },
            goneIds = if (shown == null) state.goneIds + id else state.goneIds - id,
        )
    }

    private fun loadPictureAgain(page: File) = mutableState.update { state ->
        state.copy(pageVersions = state.pageVersions + (page to (state.pageVersions[page] ?: 0) + 1))
    }

    private fun show(activity: LibraryActivity) = mutableState.update { it.copy(activity = activity) }

    private fun notify(notice: Notice) = mutableState.update { it.copy(notice = notice) }

    private fun report(problem: LibraryProblem, isStorageFull: Boolean = false) =
        mutableState.update { it.copy(problem = problem, isStorageFull = isStorageFull) }

    /** Runs one action at a time. A press during another action does nothing. */
    private fun act(problem: LibraryProblem, action: suspend () -> Unit) {
        if (state.value.isBusy) return
        mutableState.update { it.copy(activity = LibraryActivity.Working, problem = null, notice = null) }
        scope.launch {
            try {
                attempt(problem, action)
            } finally {
                mutableState.update { it.copy(activity = null) }
            }
        }
    }

    private suspend fun attempt(problem: LibraryProblem, action: suspend () -> Unit) {
        try {
            action()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            report(problem, error.isStorageFull)
        }
    }
}
