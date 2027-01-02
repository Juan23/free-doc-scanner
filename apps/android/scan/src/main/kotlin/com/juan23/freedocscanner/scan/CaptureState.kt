package com.juan23.freedocscanner.scan

import java.io.File

/** What the camera and corner review screens show. */
data class CaptureState<out P : Photo>(
    val pages: List<CapturedPage> = emptyList(),
    /** Not null while corner review is open. */
    val review: Review<P>? = null,
    /** The page that the next photo replaces. */
    val retaking: Int? = null,
    val activity: CaptureActivity? = null,
    /** True while an accepted page is cropped. The camera waits, so that one full-size photo is in memory. */
    val isCropping: Boolean = false,
    /** True once saving has started. From then on only saving again is possible. */
    val isSaving: Boolean = false,
    /** True from Finish to the saved scan, or to a problem. */
    val isFinishing: Boolean = false,
    val problem: CaptureProblem? = null,
    /** True when [problem] came from a full phone. */
    val isStorageFull: Boolean = false,
    val end: CaptureEnd? = null,
) {
    val isBusy: Boolean get() = activity != null || end != null
    val isCameraClosed: Boolean get() = isFinishing || activity == CaptureActivity.ResumingReview
    val canTakePhoto: Boolean get() = !isBusy && !isCropping && !isSaving && review == null
}

/** [position] is the page's place in the scan, from 1. */
data class CapturedPage(val position: Int, val shot: File, val cropFailed: Boolean)

data class Review<out P : Photo>(val photo: P, val corners: Quad, val position: Int)

sealed interface CaptureActivity {
    data object TakingPhoto : CaptureActivity
    data object FindingCorners : CaptureActivity
    data object OpeningPage : CaptureActivity

    /** Opens the photo that was in corner review when the app stopped. */
    data object ResumingReview : CaptureActivity
    data object PreparingPages : CaptureActivity
    data object Closing : CaptureActivity
    data class SavingPage(val page: Int, val total: Int) : CaptureActivity
}

/** Page numbers are places in the scan, from 1. */
sealed interface CaptureProblem {
    /** The camera must close and open again, because it keeps a photo that it never finished before each new one. */
    val needsNewCamera: Boolean get() = this == CameraNotOpened || this == CameraNotAnswering

    data object CameraNotOpened : CaptureProblem
    data object CameraNotAnswering : CaptureProblem
    data object PhotoNotTaken : CaptureProblem
    data object PageNotOpened : CaptureProblem
    data object PageNotKept : CaptureProblem
    data class PagesNotPrepared(val pages: List<Int>) : CaptureProblem
    data class PagesNotSaved(val unsaved: List<Int>, val unfiltered: List<Int>) : CaptureProblem
    data object ScanNotSaved : CaptureProblem
    data object TargetDeleted : CaptureProblem
}

sealed interface CaptureEnd {
    data class Saved(val scan: Scan, val addedToScan: Boolean) : CaptureEnd

    /** Accepted pages stay as the unfinished scan. */
    data object Left : CaptureEnd
}
