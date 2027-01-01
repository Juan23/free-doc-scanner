package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad

/** A picture in the engine's memory: opaque sRGB, four bytes a pixel. */
internal class Pixels(address: Long) : AutoCloseable {
    private val handle = NativeHandle(address, NativeEngine::freePixels)
    val width = NativeEngine.width(address)
    val height = NativeEngine.height(address)

    fun toBitmap(): Bitmap =
        createBitmap(width, height).also { bitmap ->
            bitmap.setHasAlpha(false)
            handle.use { bitmap.copyPixelsFromBuffer(NativeEngine.bytes(it)) }
        }

    fun findPage(): Quad {
        val corners = DoubleArray(CORNER_NUMBERS)
        handle.use { NativeEngine.findPage(it, corners) }
        return Quad(corners.asList().chunked(2) { (x, y) -> Point(x, y) })
    }

    fun cropPage(corners: Quad): CroppedPage {
        val numbers = corners.corners.flatMap { listOf(it.x, it.y) }.toDoubleArray()
        val turns = IntArray(1)
        val page = Pixels(handle.use { NativeEngine.cropPage(it, numbers, turns) })
        return CroppedPage(page, isWholePhoto = turns.single() == 0 && corners == wholeQuad())
    }

    fun turn(clockwiseQuarterTurns: Int) = Pixels(handle.use { NativeEngine.turn(it, clockwiseQuarterTurns) })

    fun shrink(width: Int, height: Int) = Pixels(handle.use { NativeEngine.shrink(it, width, height) })

    private fun wholeQuad(): Quad {
        val (right, bottom) = width.toDouble() to height.toDouble()
        return Quad(listOf(Point(0.0, 0.0), Point(right, 0.0), Point(right, bottom), Point(0.0, bottom)))
    }

    override fun close() = handle.close()

    fun <T> withHandle(work: (Long) -> T): T = handle.use(work)

    companion object {
        private const val CORNER_NUMBERS = 8

        fun of(picture: Bitmap): Pixels =
            Pixels(NativeEngine.newPixels(picture.width, picture.height)).closedOnFailure { pixels ->
                pixels.withHandle { picture.copyPixelsToBuffer(NativeEngine.bytes(it)) }
                pixels
            }
    }
}

/** A page that is analysed once, for any number of draws. */
internal class CleanPage(page: Pixels) : AutoCloseable {
    private val handle = NativeHandle(page.withHandle(NativeEngine::prepareClean), NativeEngine::freeClean)

    /** [source] is the analysed page at any size. */
    fun draw(source: Pixels, filter: Filter): Pixels {
        val isGrayscale = when (filter.kind) {
            FilterKind.CLEAN -> false
            FilterKind.GRAYSCALE -> true
            FilterKind.ORIGINAL -> throw IllegalArgumentException("Original needs no drawing")
        }
        return handle.use { prepared ->
            source.withHandle { Pixels(NativeEngine.drawClean(prepared, it, filter.strength, isGrayscale)) }
        }
    }

    override fun close() = handle.close()
}

/** A straightened, upright page. [isWholePhoto] means that it equals the photo. */
internal class CroppedPage(val pixels: Pixels, val isWholePhoto: Boolean)
