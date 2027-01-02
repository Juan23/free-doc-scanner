package com.juan23.freedocscanner.platform

import android.content.ContentProviderClient
import android.content.ContentResolver
import android.net.Uri
import android.os.DeadObjectException
import android.os.ParcelFileDescriptor
import java.io.InputStream

/** A document of another app. Android keeps that app running until this closes, because it can still receive the bytes. */
internal class OpenDocument private constructor(
    private val otherApp: ContentProviderClient,
    val file: ParcelFileDescriptor,
) : AutoCloseable {
    fun stream(): InputStream = ParcelFileDescriptor.AutoCloseInputStream(file)

    override fun close() = otherApp.use { file.close() }

    companion object {
        /** Null when no app has the document. */
        fun open(resolver: ContentResolver, uri: Uri, mode: String): OpenDocument? = try {
            openOnce(resolver, uri, mode)
        } catch (_: DeadObjectException) {
            // The other app has stopped. The next call starts it again.
            openOnce(resolver, uri, mode)
        }

        private fun openOnce(resolver: ContentResolver, uri: Uri, mode: String): OpenDocument? {
            // With a stable client, or a file from the resolver, Android stops this app when the other app crashes.
            val otherApp = resolver.acquireUnstableContentProviderClient(uri) ?: return null
            var document: OpenDocument? = null
            try {
                document = otherApp.openFile(uri, mode)?.let { OpenDocument(otherApp, it) }
            } finally {
                if (document == null) otherApp.close()
            }
            return document
        }
    }
}
