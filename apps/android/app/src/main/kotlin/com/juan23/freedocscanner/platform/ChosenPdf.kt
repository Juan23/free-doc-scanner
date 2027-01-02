package com.juan23.freedocscanner.platform

import android.content.ContentResolver
import android.net.Uri
import android.os.SystemClock
import com.juan23.freedocscanner.scan.OldPdf
import com.juan23.freedocscanner.scan.OldPdfNotKept
import com.juan23.freedocscanner.scan.PdfTarget
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream

/** The file from the system's "Save to" screen. */
class ChosenPdf(
    private val resolver: ContentResolver,
    private val uri: Uri,
    /** Keeps the old document during the save. */
    private val workFolder: File,
) : PdfTarget {
    override fun replaceWith(pdf: File) {
        val old = File.createTempFile("old", null, workFolder)
        try {
            val isOldKnown = readInto(old)
            val isNew = isOldKnown && old.length() == 0L
            var isOpened = false
            try {
                pdf.inputStream().use { bytes ->
                    openToReplace().use { document ->
                        isOpened = true
                        bytes.copyToShared(document.file, isEmptiedOnFailure = isNew)
                    }
                }
            } catch (error: Exception) {
                // An app that stops while it opens the document can already have cut it.
                if (!isOpened && (!isOldKnown || holds(old) == true)) throw error
                // On a full phone, the old document needs the space of the new one.
                pdf.delete()
                if (!isOldKnown) throw OldPdfNotKept(OldPdf.UNCERTAIN, error)
                if (!isNew) bringBack(old, error)
                throw error
            }
        } finally {
            old.delete()
        }
    }

    /** False when the app that holds the document lets nobody read it. */
    private fun readInto(copy: File): Boolean {
        val document = openToRead() ?: return false
        document.use { opened -> copy.outputStream().use { to -> opened.read { it.copyTo(to) } } }
        return true
    }

    private fun openToRead(): OpenDocument? = try {
        OpenDocument.open(resolver, uri, "r")
    } catch (_: FileNotFoundException) {
        null
    }

    private fun bringBack(old: File, error: Exception) {
        for (wait in WAITS_FOR_SPACE_MS) {
            SystemClock.sleep(wait)
            try {
                // Opening the document empties it, so the copy must be there first.
                old.inputStream().use { bytes -> openToReplace().use { bytes.copyToShared(it.file) } }
                return
            } catch (notBack: Exception) {
                error.addSuppressed(notBack)
            }
        }
        // Equal bytes can still be only in the phone's memory.
        throw OldPdfNotKept(if (holds(old) == false) OldPdf.LOST else OldPdf.UNCERTAIN, error)
    }

    /** Null when the document cannot be read. */
    private fun holds(content: File): Boolean? = try {
        openToRead()?.use { document ->
            content.inputStream().buffered().use { expected -> document.read { hasSameBytes(it.buffered(), expected) } }
        }
    } catch (_: Exception) {
        null
    }

    private fun hasSameBytes(one: InputStream, other: InputStream): Boolean {
        while (true) {
            val byte = one.read()
            if (byte != other.read()) return false
            if (byte == -1) return true
        }
    }

    // Since Android 10, "w" alone keeps the end of a longer old file.
    private fun openToReplace(): OpenDocument =
        OpenDocument.open(resolver, uri, "wt") ?: throw IOException("Could not open the chosen file")

    override fun deleteIfEmpty() {
        val isEmpty = openToRead()?.use { document -> document.read { it.read() == -1 } } ?: return
        if (isEmpty) OpenDocument.delete(resolver, uri)
    }

    private companion object {
        /** A full phone needs a moment before the space of the new PDF is free. */
        val WAITS_FOR_SPACE_MS = listOf(0L, 500L, 1_500L)
    }
}
