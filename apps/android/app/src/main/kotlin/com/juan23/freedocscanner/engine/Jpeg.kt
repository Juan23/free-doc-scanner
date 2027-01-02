package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.Matrix
import android.os.Build
import androidx.exifinterface.media.ExifInterface
import com.juan23.freedocscanner.scan.JpegPart
import com.juan23.freedocscanner.scan.hasJpegMarker
import com.juan23.freedocscanner.scan.jpegParts
import java.io.ByteArrayOutputStream
import java.io.IOException

internal object Jpeg {
    private const val QUALITY = 90

    /** Turned as its EXIF orientation says. */
    fun decode(jpeg: ByteArray): Bitmap {
        val options = BitmapFactory.Options().apply {
            // Older phones have no colour management.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
            }
        }
        val stored = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options)
            ?: throw IOException("Not a readable picture")
        if (!isComplete(jpeg)) throw IOException("The JPEG is cut off")
        val degrees = ExifInterface(jpeg.inputStream()).rotationDegrees
        if (degrees == 0) return stored
        val turn = Matrix().apply { setRotate(degrees.toFloat()) }
        return Bitmap.createBitmap(stored, 0, 0, stored.width, stored.height, turn, false).also { stored.recycle() }
    }

    fun pixels(jpeg: ByteArray): Pixels {
        val picture = decode(jpeg)
        return Pixels.of(picture).also { picture.recycle() }
    }

    /** False when EXIF data comes before the picture, because PDF viewers ignore its orientation. */
    fun isPlain(jpeg: ByteArray): Boolean =
        jpeg.jpegParts().firstOrNull { it.isFrame || it.kind == JpegPart.EXIF }?.isFrame == true

    /** Android decodes a file that is cut off, and leaves the rest of the picture empty. */
    private fun isComplete(jpeg: ByteArray): Boolean {
        val scan = jpeg.jpegParts().firstOrNull { it.kind == JpegPart.START_OF_SCAN } ?: return false
        return (scan.start until jpeg.lastIndex).any { jpeg.hasJpegMarker(it, JpegPart.END_OF_IMAGE) }
    }

    /** Closes [picture] before it encodes, because the encoder needs its own copy. */
    fun encode(picture: Pixels): ByteArray {
        val bitmap = picture.use { it.toBitmap() }
        // Android hides the error of a stream that writes to a full phone, so the JPEG goes to memory first.
        val jpeg = ByteArrayOutputStream()
        val isEncoded = bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, jpeg)
        bitmap.recycle()
        if (!isEncoded) throw IOException("Could not encode the JPEG")
        return jpeg.toByteArray()
    }
}
