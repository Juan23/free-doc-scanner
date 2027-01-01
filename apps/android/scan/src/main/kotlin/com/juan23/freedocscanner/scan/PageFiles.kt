package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException

/**
 * The files beside a page `p<n>.jpg`: its untouched photo `o<n>.jpg` and its filter record `f<n>.json`.
 * A draft's page has the same names after a prefix.
 */
object PageFiles {
    private val PAGE_NAME = Regex("""(.*)p(\d+)\.jpg""")

    /** The untouched photo, or null when no filter has made the app keep one. */
    fun originalOf(page: File): File? = originalPath(page).takeIf(File::exists)

    /** The filter that the page was last given, or null when there is no readable record. */
    fun filterOf(page: File): Filter? = readFilter(recordPath(page))

    internal fun originalPath(page: File): File = sibling(page) { prefix, number -> "${prefix}o$number.jpg" }

    internal fun recordPath(page: File): File = sibling(page) { prefix, number -> "${prefix}f$number.json" }

    private fun sibling(page: File, name: (String, String) -> String): File {
        val (prefix, number) = requireNotNull(PAGE_NAME.matchEntire(page.name)) { "${page.name} is not a page" }.destructured
        return File(page.parentFile, name(prefix, number))
    }

    /** Publishes a first copy only after the full file is written. */
    internal fun copyNew(from: File, to: File) {
        if (to.exists()) throw IOException("${to.name} exists")
        val part = File("${to.path}.part")
        from.copyTo(part, overwrite = true)
        part.syncToDisk()
        part.publishAs(to)
    }

    internal fun keepOriginal(page: File): File {
        finishRotation(page)
        return originalPath(page).also { if (!it.exists()) copyNew(page, it) }
    }

    /** Publishes what [write] puts in the file that it receives. A failure leaves the page as it was. */
    internal fun replace(page: File, filter: Filter, write: (File) -> Unit) {
        val staged = File("${page.path}.tmp")
        val record = recordPath(page)
        val stagedRecord = File("${record.path}.part")
        try {
            write(staged)
            staged.syncToDisk()
            stagedRecord.writeToDisk { it.write(encodeFilter(filter).toByteArray()) }
            // Without a record the filter runs again, so a crash here costs time and loses nothing.
            if (record.exists() && !record.delete()) throw IOException("Could not delete ${record.name}")
            staged.publishAs(page)
        } catch (error: Exception) {
            listOf(staged, stagedRecord).forEach(File::delete)
            throw error
        }
        stagedRecord.publishAs(record)
    }

    /** Publishes a turned page with its turned original. [finishRotation] completes an interrupted pair. */
    internal fun replaceTurned(page: File, turnedPage: ByteArray, turnedOriginal: ByteArray?) {
        val stagedPage = File("${page.path}.tmp")
        if (turnedOriginal == null) {
            stagedPage.writeToDisk { it.write(turnedPage) }
            stagedPage.publishAs(page)
            return
        }
        val stagedOriginal = File("${originalPath(page).path}.tmp")
        val marker = rotationMarker(page)
        try {
            stagedOriginal.writeToDisk { it.write(turnedOriginal) }
            stagedPage.writeToDisk { it.write(turnedPage) }
            marker.writeToDisk {}
        } catch (error: IOException) {
            listOf(marker, stagedOriginal, stagedPage).forEach(File::delete)
            throw error
        }
        finishRotation(page)
    }

    /** Returns true when it completed a rotation that was written but not published. */
    internal fun finishRotation(page: File): Boolean {
        val marker = rotationMarker(page)
        if (!marker.exists()) return false
        for (target in listOf(originalPath(page), page)) {
            val staged = File("${target.path}.tmp")
            if (staged.exists()) staged.publishAs(target)
            if (!target.exists()) throw IOException("Lost ${target.name} during a rotation")
        }
        if (!marker.delete()) throw IOException("Could not finish the rotation of ${page.name}")
        return true
    }

    private fun rotationMarker(page: File) = File("${page.path}.rotate")
}
