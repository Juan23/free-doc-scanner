package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.Matrix
import android.os.Build
import androidx.exifinterface.media.ExifInterface
import java.io.IOException
import java.io.OutputStream

internal object Jpeg {
    private const val QUALITY = 90
    private const val MARKER = 0xFF
    private const val START_OF_SCAN = 0xDA
    private const val END_OF_IMAGE = 0xD9
    private const val EXIF = 0xE1
    private val FRAMES = (0xC0..0xCF) - setOf(0xC4, 0xC8, 0xCC)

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
        segments(jpeg).map { it.kind }.firstOrNull { it == EXIF || it in FRAMES } in FRAMES

    /** Android decodes a file that is cut off, and leaves the rest of the picture empty. */
    private fun isComplete(jpeg: ByteArray): Boolean {
        val scan = segments(jpeg).firstOrNull { it.kind == START_OF_SCAN } ?: return false
        return (scan.start until jpeg.lastIndex).any { jpeg.byte(it) == MARKER && jpeg.byte(it + 1) == END_OF_IMAGE }
    }

    private class Segment(val kind: Int, val start: Int)

    /** The parts of the header, up to the first compressed pixels. */
    private fun segments(jpeg: ByteArray): Sequence<Segment> = sequence {
        var at = 2
        while (at + 3 < jpeg.size && jpeg.byte(at) == MARKER) {
            val kind = jpeg.byte(at + 1)
            if (kind == MARKER) {
                at++
                continue
            }
            yield(Segment(kind, at))
            if (kind == START_OF_SCAN) break
            at += 2 + (jpeg.byte(at + 2) shl 8 or jpeg.byte(at + 3))
        }
    }

    private fun ByteArray.byte(at: Int) = this[at].toInt() and 0xFF

    /** Closes [picture] before it encodes, because the encoder needs its own copy. */
    fun encode(picture: Pixels, jpeg: OutputStream) {
        val bitmap = picture.use { it.toBitmap() }
        val isWritten = bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, jpeg)
        bitmap.recycle()
        if (!isWritten) throw IOException("Could not write the JPEG")
    }
}
