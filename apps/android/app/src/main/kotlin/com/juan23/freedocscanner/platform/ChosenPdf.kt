package com.juan23.freedocscanner.platform

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import com.juan23.freedocscanner.scan.CACHED_PDF_PREFIX
import com.juan23.freedocscanner.scan.PdfTarget
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream

/** The file from the system's "Save to" screen. */
class ChosenPdf(private val resolver: ContentResolver, private val uri: Uri, private val cache: File) : PdfTarget {
    override fun replaceWith(pdf: File) {
        val old = File.createTempFile(CACHED_PDF_PREFIX, null, cache)
        try {
            val isOldKept = readInto(old)
            try {
                write(pdf)
            } catch (error: Exception) {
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

    private fun bringBack(old: File, error: Exception) = try {
        write(old)
    } catch (notBack: Exception) {
        error.addSuppressed(notBack)
    }

    private fun write(content: File) {
        // Since Android 10, "w" alone keeps the end of a longer old file.
        val document = resolver.openOutputStream(uri, "wt") ?: throw IOException("Could not open the chosen file")
        document.use { out -> content.inputStream().use { it.copyTo(out) } }
    }

    override fun deleteIfEmpty() {
        val isEmpty = open()?.use { it.read() == -1 } ?: return
        if (isEmpty && !DocumentsContract.deleteDocument(resolver, uri)) throw IOException("Could not delete the empty PDF")
    }
}
