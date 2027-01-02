package com.juan23.freedocscanner.scan

import java.io.File

/** An accepted photo. [output] is where its cropped page goes. */
data class DraftPage(val shot: File, val corners: Quad, val output: File)

/** A photo in corner review, which the user has not accepted yet. [replacing] is the index of the page that it retakes. */
data class PendingPhoto(val shot: File, val replacing: Int? = null)

/** An unfinished scan, which is saved after each new photo and each accepted one. */
data class Draft(
    val revision: Int,
    val scanId: String,
    val firstFileNumber: Int,
    /** The place of the first new page in the scan, from 1. */
    val firstPosition: Int,
    /** True when the pages go to a scan that existed before. */
    val addsToScan: Boolean,
    val pages: List<DraftPage>,
    val filter: Filter,
    /** True once saving has started. From then on the pages cannot change. */
    val isSaving: Boolean = false,
    val pending: PendingPhoto? = null,
) {
    /** Counts a new photo in corner review too. */
    val photoCount: Int get() = pages.size + if (pending != null && pending.replacing == null) 1 else 0

    fun positionOf(index: Int): Int = firstPosition + index

    companion object {
        fun forNewScan(id: String, filter: Filter) =
            Draft(revision = 0, scanId = id, firstFileNumber = 1, firstPosition = 1, addsToScan = false, emptyList(), filter)

        fun addingTo(scan: Scan, nextPageNumber: Int, filter: Filter) =
            Draft(revision = 0, scan.id, nextPageNumber, scan.pages.size + 1, addsToScan = true, emptyList(), filter)
    }
}
