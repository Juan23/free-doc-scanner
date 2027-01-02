package com.juan23.freedocscanner.platform

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.os.DeadObjectException
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowParcelFileDescriptor

/** A MediaStore that keeps its pictures in [folder]. */
internal class MediaProvider : ContentProvider() {
    lateinit var folder: File
    val pictures = mutableMapOf<Long, ContentValues>()
    var isFull = false

    fun file(id: Long) = File(folder, "$id.jpg")

    override fun onCreate() = true

    override fun insert(uri: Uri, values: ContentValues?): Uri {
        val id = pictures.size + 1L
        pictures[id] = ContentValues(values)
        return ContentUris.withAppendedId(uri, id)
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (isFull) throw FileNotFoundException("No space left")
        return ParcelFileDescriptor.open(file(ContentUris.parseId(uri)), ParcelFileDescriptor.parseMode(mode))
    }

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int {
        val picture = pictures[ContentUris.parseId(uri)] ?: return 0
        picture.putAll(values)
        return 1
    }

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int =
        if (pictures.remove(ContentUris.parseId(uri)) == null) 0 else 1

    override fun getType(uri: Uri): String? = null

    override fun query(
        uri: Uri,
        projection: Array<String>?,
        selection: String?,
        selectionArgs: Array<String>?,
        sortOrder: String?,
    ): Cursor? = null
}

/** Robolectric's pipes do not carry the error of the writer. */
@Implements(ParcelFileDescriptor::class)
internal class BrokenDownload : ShadowParcelFileDescriptor() {
    @Implementation
    fun checkError() {
        if (isBroken) throw IOException("No network")
    }

    companion object {
        var isBroken = false
    }
}

/** The phone's files app with one document. */
internal class DocumentProvider : ContentProvider() {
    lateinit var document: File
    var failingWrites = 0
    var isReadable = true
    var isWritable = true

    var beforeWrite = {}

    /** How many deletions find that the files app has just stopped. */
    var deadDeletions = 0

    /** What the reader of a cloud document gets before the download stops. */
    var brokenDownload: String? = null

    /** How many writes cut the document and then do not open it. */
    var cutsWithoutOpening = 0

    /** Nobody can read the document after the first write. */
    var hidesAfterWrite = false

    /** How many calls find that the files app has just stopped. */
    var deadCalls = 0

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (deadCalls > 0) {
            deadCalls--
            throw DeadObjectException()
        }
        if (mode == "r" && !isReadable) throw FileNotFoundException("Write only")
        brokenDownload?.takeIf { mode == "r" }?.let { start ->
            val (reader, writer) = ParcelFileDescriptor.createReliablePipe()
            FileOutputStream(writer.fileDescriptor).write(start.toByteArray())
            writer.close()
            BrokenDownload.isBroken = true
            return reader
        }
        if (mode != "r" && !isWritable) throw FileNotFoundException("Read only")
        if (mode != "r") beforeWrite()
        if (mode != "r" && hidesAfterWrite) isReadable = false
        if (mode != "r" && cutsWithoutOpening > 0) {
            cutsWithoutOpening--
            document.writeText("")
            throw FileNotFoundException("Stopped")
        }
        if (mode != "r" && failingWrites > 0) {
            failingWrites--
            document.writeText("")
            return ParcelFileDescriptor.open(document, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        return ParcelFileDescriptor.open(document, ParcelFileDescriptor.parseMode(mode))
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        if (deadDeletions > 0) {
            deadDeletions--
            throw DeadObjectException()
        }
        // DocumentsContract.METHOD_DELETE_DOCUMENT is hidden.
        if (method == "android:deleteDocument") document.delete()
        return null
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?) = 0

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?) = 0

    override fun getType(uri: Uri): String? = null

    override fun query(
        uri: Uri,
        projection: Array<String>?,
        selection: String?,
        selectionArgs: Array<String>?,
        sortOrder: String?,
    ): Cursor? = null
}
