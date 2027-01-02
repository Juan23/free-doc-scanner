package com.juan23.freedocscanner.platform

import android.content.ContentResolver
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import com.juan23.freedocscanner.scan.OldPdfLost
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
            val isOldKept = readInto(old)
            val document = openToReplace()
            try {
                pdf.copyToShared(document)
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
        val document = open() ?: return false
        document.use { input -> copy.outputStream().use { input.copyTo(it) } }
        return true
    }

    private fun open(): InputStream? = try {
        resolver.openInputStream(uri)
    } catch (_: FileNotFoundException) {
        null
    }

    private fun bringBack(old: File, error: Exception) {
        try {
            old.copyToShared(openToReplace())
        } catch (notBack: Exception) {
            error.addSuppressed(notBack)
            if (old.length() > 0) throw OldPdfLost(error)
        }
    }

    // Since Android 10, "w" alone keeps the end of a longer old file.
    private fun openToReplace(): ParcelFileDescriptor =
        resolver.openFileDescriptor(uri, "wt") ?: throw IOException("Could not open the chosen file")

    override fun deleteIfEmpty() {
        val isEmpty = open()?.use { it.read() == -1 } ?: return
        if (isEmpty && !DocumentsContract.deleteDocument(resolver, uri)) throw IOException("Could not delete the empty PDF")
    }
}
