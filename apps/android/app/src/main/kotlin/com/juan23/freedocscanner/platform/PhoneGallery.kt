package com.juan23.freedocscanner.platform

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns
import androidx.annotation.RequiresApi
import com.juan23.freedocscanner.scan.Gallery
import java.io.File
import java.io.IOException

/** The album "Free Doc Scanner". Android 9 and older need the permission to write to shared storage first. */
class PhoneGallery(private val context: Context) : Gallery {
    override fun add(jpeg: File, fileName: String) =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) addToMediaStore(jpeg, fileName)
        else addToPicturesFolder(jpeg, fileName)

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun addToMediaStore(jpeg: File, fileName: String) {
        val resolver = context.contentResolver
        val hidden = ContentValues().apply {
            put(MediaColumns.DISPLAY_NAME, fileName)
            put(MediaColumns.MIME_TYPE, JPEG_TYPE)
            put(MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$ALBUM")
            put(MediaColumns.IS_PENDING, 1)
        }
        val finished = ContentValues().apply { put(MediaColumns.IS_PENDING, 0) }
        val images = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val picture = resolver.insert(images, hidden) ?: throw IOException("The gallery refused $fileName")
        try {
            jpeg.inputStream().use { bytes ->
                val file = resolver.openFileDescriptor(picture, "w") ?: throw IOException("The gallery did not open $fileName")
                bytes.copyToShared(file)
            }
            if (resolver.update(picture, finished, null, null) == 0) throw IOException("The gallery lost $fileName")
        } catch (error: Exception) {
            try {
                resolver.delete(picture, null, null)
            } catch (notDeleted: Exception) {
                error.addSuppressed(notDeleted)
            }
            throw error
        }
    }

    private fun addToPicturesFolder(jpeg: File, fileName: String) {
        @Suppress("DEPRECATION") // Its replacement, MediaStore.RELATIVE_PATH, starts with Android 10.
        val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        val album = File(pictures, ALBUM)
        if (!album.isDirectory && !album.mkdirs()) throw IOException("Could not create the album")
        // The gallery does not show a file whose name starts with a dot.
        val part = File(album, ".$fileName.part")
        val picture = unusedName(album, fileName)
        try {
            jpeg.inputStream().use { it.copyToShared(ParcelFileDescriptor.open(part, ParcelFileDescriptor.parseMode("wt"))) }
            if (!part.renameTo(picture)) throw IOException("Could not publish $fileName")
        } catch (error: Exception) {
            part.delete()
            throw error
        }
        MediaScannerConnection.scanFile(context, arrayOf(picture.path), arrayOf(JPEG_TYPE), null)
    }

    private fun unusedName(album: File, fileName: String): File {
        val (stem, extension) = File(fileName).let { it.nameWithoutExtension to it.extension }
        val names = sequenceOf(fileName) + generateSequence(2) { it + 1 }.map { "$stem ($it).$extension" }
        return names.map { File(album, it) }.first { !it.exists() }
    }

    private companion object {
        const val ALBUM = "Free Doc Scanner"
        const val JPEG_TYPE = "image/jpeg"
    }
}
