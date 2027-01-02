package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import androidx.core.graphics.scale
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.Photo
import com.juan23.freedocscanner.scan.Quad
import com.juan23.freedocscanner.scan.ScanEngine
import com.juan23.freedocscanner.smallestDrawnDivisor
import java.io.ByteArrayOutputStream
import java.io.File

/** The C++ engine behind the app's core. */
class PhoneEngine : ScanEngine<AndroidPhoto> {
    override fun open(photo: File): AndroidPhoto = withinMemory {
        val jpeg = photo.readBytes()
        AndroidPhoto(Jpeg.decode(jpeg), jpeg.takeIf(Jpeg::isPlain))
    }

    override fun clean(original: File, filter: Filter, destination: File) = withinMemory {
        // The photo and its analysis go before the page is encoded.
        val page = Jpeg.pixels(original.readBytes()).use { photo -> CleanPage(photo).use { it.draw(photo, filter) } }
        page.use { pixels -> destination.outputStream().use { Jpeg.encode(pixels, it) } }
    }

    override fun turn(jpeg: ByteArray, clockwiseQuarterTurns: Int): ByteArray =
        changed(jpeg) { it.turn(clockwiseQuarterTurns) }

    override fun shrink(jpeg: ByteArray, width: Int, height: Int): ByteArray =
        changed(jpeg) { it.shrink(width, height) }

    private fun changed(jpeg: ByteArray, change: (Pixels) -> Pixels): ByteArray = withinMemory {
        Jpeg.pixels(jpeg).use(change).use { picture ->
            ByteArrayOutputStream().also { Jpeg.encode(picture, it) }.toByteArray()
        }
    }
}

/** [plainJpeg] is the photo's file when a page may be a copy of it. */
class AndroidPhoto internal constructor(
    private val bitmap: Bitmap,
    private val plainJpeg: ByteArray?,
) : Photo {
    /** For the screen, which may still draw it just after [close]. It is therefore never recycled. */
    val picture: Bitmap = bitmap.smallEnoughToDraw()

    @Volatile private var isClosed = false

    override val width: Int get() = bitmap.width
    override val height: Int get() = bitmap.height

    override fun findPage(): Quad {
        // The screen shows the photo next, and a large one takes long to reach the graphics chip.
        picture.prepareToDraw()
        return withinMemory { pixels().use { it.findPage() } }
    }

    override fun crop(corners: Quad, destination: File) = withinMemory {
        val page = pixels().use { it.cropPage(corners) }
        page.pixels.use { pixels ->
            if (page.isWholePhoto && plainJpeg != null) destination.writeBytes(plainJpeg)
            else destination.outputStream().use { Jpeg.encode(pixels, it) }
        }
    }

    private fun pixels(): Pixels {
        check(!isClosed) { "The photo is closed" }
        return Pixels.of(bitmap)
    }

    override fun close() {
        isClosed = true
    }
}

private fun Bitmap.smallEnoughToDraw(): Bitmap {
    val divisor = smallestDrawnDivisor(width, height)
    return if (divisor == 1) this else scale(width / divisor, height / divisor)
}
