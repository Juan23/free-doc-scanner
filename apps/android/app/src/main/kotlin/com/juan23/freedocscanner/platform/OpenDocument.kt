package com.juan23.freedocscanner.platform

import android.content.ContentProviderClient
import android.content.ContentResolver
import android.net.Uri
import android.os.Bundle
import android.os.DeadObjectException
import android.os.ParcelFileDescriptor
import java.io.InputStream

/** A document of another app. Android keeps that app running until this closes, because it can still receive the bytes. */
internal class OpenDocument private constructor(
    private val otherApp: ContentProviderClient,
    val file: ParcelFileDescriptor,
) : AutoCloseable {
    /** Throws when a cloud app could not give the whole document, which otherwise looks like its end. */
    fun <T> read(use: (InputStream) -> T): T =
        ParcelFileDescriptor.AutoCloseInputStream(file).use { stream -> use(stream).also { file.checkError() } }

    override fun close() = otherApp.use { file.close() }

    companion object {
        /** Null when no app has the document. */
        fun open(resolver: ContentResolver, uri: Uri, mode: String): OpenDocument? =
            askAgainIfStopped { openOnce(resolver, uri, mode) }

        /** As DocumentsContract.deleteDocument, which has a stable client. */
        fun delete(resolver: ContentResolver, uri: Uri) {
            val request = Bundle().apply { putParcelable("uri", uri) }
            askAgainIfStopped {
                resolver.acquireUnstableContentProviderClient(uri)?.use { it.call("android:deleteDocument", null, request) }
            }
        }

        private fun <T> askAgainIfStopped(ask: () -> T): T = try {
            ask()
        } catch (_: DeadObjectException) {
            // The next call starts the other app again.
            ask()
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
