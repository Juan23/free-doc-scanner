package com.juan23.freedocscanner.scan

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** [id] is the creation time in milliseconds. [pages] are JPEG files in the order of the scan. */
data class Scan(val id: String, val name: String, val pages: List<File>) {
    /** The screens show a short date until the user names the scan. */
    val hasOwnName: Boolean get() = name != defaultName(id)

    companion object {
        const val MAX_NAME_LENGTH = 56

        /** "Scan 2026-11-03 19.42", which also names the exported files. */
        fun defaultName(id: String): String =
            SimpleDateFormat("'Scan' yyyy-MM-dd HH.mm", Locale.ROOT).format(Date(id.toLong()))
    }
}

/** What a scan's folder holds. */
data class StoredScan(
    val scan: Scan,
    /** True when an unfinished rotation hides a page. Another read tries to finish it. */
    val hasHiddenPages: Boolean = false,
)

/** The saved scans. Calls block, and throw when the disk fails. */
interface ScanStore {
    /** Newest first. */
    fun ids(): List<String>

    /** Finishes interrupted writes first. Null when there is no such scan. */
    fun read(id: String): StoredScan?

    /** The folder of a scan, which need not exist yet. Page `n` is `p<n>.jpg` in it. */
    fun folder(id: String): File

    fun newId(): String

    /** Higher than the number of every page that the scan has or had. */
    fun nextPageNumber(id: String): Int

    /** A blank name brings the date back. */
    fun rename(id: String, name: String): Scan

    fun movePage(id: String, page: File, to: Int): Scan

    fun deletePage(id: String, page: File): Scan

    fun delete(id: String)
}
