package com.juan23.freedocscanner.scan

import java.io.File

/** What the Scans, scan detail, page editor and Manage pages screens show. */
data class LibraryState(
    /** Newest first. */
    val scans: List<Scan> = emptyList(),
    val isLoading: Boolean = true,
    /** Scans that left the list, which other scans can still join while [isLoading]. */
    val goneIds: Set<String> = emptySet(),
    /** True when an unfinished rotation hides pages. Loading again tries to finish it. */
    val hasHiddenPages: Boolean = false,
    val unfinished: UnfinishedScan? = null,
    /** Not null while the camera is open. */
    val capture: Draft? = null,
    /** Grows when a page's file changes, so that its picture loads again. */
    val pageVersions: Map<File, Int> = emptyMap(),
    val activity: LibraryActivity? = null,
    val problem: LibraryProblem? = null,
    /** True when [problem] came from a full phone. */
    val isStorageFull: Boolean = false,
    val notice: Notice? = null,
) {
    val isBusy: Boolean get() = activity != null

    fun scan(id: String): Scan? = scans.firstOrNull { it.id == id }

    /** False while the scan can still load. */
    fun isGone(id: String): Boolean = scan(id) == null && (!isLoading || id in goneIds)
}

sealed interface UnfinishedScan {
    data class Ready(val draft: Draft) : UnfinishedScan

    /** The scan that the pages were for is gone, so they can only be discarded. */
    data object TargetDeleted : UnfinishedScan

    data object Unreadable : UnfinishedScan
}

sealed interface LibraryActivity {
    /** Work that ends in a moment and has no progress to show. */
    data object Working : LibraryActivity
    data class Filtering(val page: Int, val total: Int) : LibraryActivity
    data class WritingPdf(val page: Int, val total: Int) : LibraryActivity
    data class SavingJpeg(val page: Int, val total: Int) : LibraryActivity
}

/** Page numbers are places in the scan, from 1. */
sealed interface LibraryProblem {
    data object ScansNotLoaded : LibraryProblem
    data object ScanNotStarted : LibraryProblem

    /** The action can start once the user resumes or discards the unfinished scan. */
    data object UnfinishedScanFirst : LibraryProblem
    data object NotDiscarded : LibraryProblem
    data object NotRenamed : LibraryProblem
    data object PageNotMoved : LibraryProblem
    data object PageNotDeleted : LibraryProblem
    data object ScanNotDeleted : LibraryProblem
    data object PageNotRotated : LibraryProblem
    data class PagesNotFiltered(val pages: List<Int>) : LibraryProblem
    data object DefaultFilterNotSaved : LibraryProblem

    /** [isOldLost] is true when the chosen file had a PDF before, which did not come back. */
    data class PdfNotSaved(val isOldLost: Boolean = false) : LibraryProblem

    /** The pages before [remaining] are in the gallery, so a retry takes only these. */
    data class JpegsNotSaved(val saved: Int, val remaining: List<File>) : LibraryProblem
}

sealed interface Notice {
    data class PagesChanged(val count: Int) : Notice
    data object DefaultFilterSaved : Notice
    data object PdfSaved : Notice
    data class JpegsSaved(val count: Int) : Notice
}
