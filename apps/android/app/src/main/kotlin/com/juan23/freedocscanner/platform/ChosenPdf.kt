package com.juan23.freedocscanner.platform

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import com.juan23.freedocscanner.scan.OldPdfLost
import com.juan23.freedocscanner.scan.PdfTarget
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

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
            val isOldKept = readInto(old)
            val document = openToReplace()
            try {
                document.use { pdf.copyToShared(it.file) }
            } catch (error: Exception) {
                // On a full phone, the old document needs the space of the new one.
                pdf.delete()
                if (isOldKept) bringBack(old, error)
                throw error
            }
        } finally {
            old.delete()
        }
    }

    /** False when the app that holds the document lets nobody read it. */
    private fun readInto(copy: File): Boolean {
        val document = openToRead() ?: return false
        document.use { opened -> opened.stream().use { from -> copy.outputStream().use { from.copyTo(it) } } }
        return true
    }

    private fun openToRead(): OpenDocument? = try {
        OpenDocument.open(resolver, uri, "r")
    } catch (_: FileNotFoundException) {
        null
    }

    private fun bringBack(old: File, error: Exception) {
        try {
            openToReplace().use { old.copyToShared(it.file) }
        } catch (notBack: Exception) {
            error.addSuppressed(notBack)
            if (old.length() > 0) throw OldPdfLost(error)
        }
    }

    // Since Android 10, "w" alone keeps the end of a longer old file.
    private fun openToReplace(): OpenDocument =
        OpenDocument.open(resolver, uri, "wt") ?: throw IOException("Could not open the chosen file")

    override fun deleteIfEmpty() {
        val isEmpty = openToRead()?.use { document -> document.stream().use { it.read() == -1 } } ?: return
        if (isEmpty && !DocumentsContract.deleteDocument(resolver, uri)) throw IOException("Could not delete the empty PDF")
    }
}
