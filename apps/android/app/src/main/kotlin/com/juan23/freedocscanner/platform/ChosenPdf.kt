package com.juan23.freedocscanner.platform

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import com.juan23.freedocscanner.scan.PdfTarget
import java.io.IOException
import java.io.OutputStream

/** The file from the system's "Save to" screen. */
class ChosenPdf(private val resolver: ContentResolver, private val uri: Uri) : PdfTarget {
    // Since Android 10, "w" alone keeps the end of a longer old file.
    override fun open(): OutputStream =
        resolver.openOutputStream(uri, "wt") ?: throw IOException("Could not open the chosen file")

    override fun delete() {
        if (!DocumentsContract.deleteDocument(resolver, uri)) throw IOException("Could not delete the incomplete PDF")
    }
}
