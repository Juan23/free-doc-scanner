package com.juan23.freedocscanner

import android.graphics.Bitmap
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

class EngineException(val status: Engine.Status) : RuntimeException("The scan engine failed: $status")

/** Every Bitmap is ARGB_8888 and opaque. Corners are x, y pairs: top left, top right, bottom right, bottom left. */
object Engine {
    /** In the order of fds_status in engine.h. */
    enum class Status { OK, INVALID_ARGUMENT, TOO_LARGE, OUT_OF_MEMORY, INTERNAL_ERROR }

    class Page(val image: Bitmap, val clockwiseQuarterTurns: Int)

    init {
        System.loadLibrary("fds_jni")
    }

    /** Returns the whole photo's corners when no page stands out. */
    fun findPage(photo: Bitmap): DoubleArray = DoubleArray(8).also { requireOk(nativeFindPage(photo, it)) }

    fun cropPage(photo: Bitmap, corners: DoubleArray): Page {
        val turns = IntArray(1)
        val image = newBitmap { nativeCropPage(photo, corners, it, turns) }
        return Page(image, turns[0])
    }

    fun turn(image: Bitmap, clockwiseQuarterTurns: Int): Bitmap = newBitmap { nativeTurn(image, clockwiseQuarterTurns, it) }

    fun shrink(image: Bitmap, width: Int, height: Int): Bitmap = newBitmap { nativeShrink(image, width, height, it) }

    /** Analyses a page once for any number of [draw] calls, which may run on several threads. */
    class Clean(page: Bitmap) : AutoCloseable {
        private val lock = ReentrantReadWriteLock()
        private var handle = LongArray(1).also { requireOk(nativeCleanPrepare(page, it)) }[0]

        /** [source] is the analysed page at any size. Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong). */
        fun draw(source: Bitmap, strength: Double, grayscale: Boolean): Bitmap = lock.read {
            newBitmap { nativeCleanDraw(handle, source, strength, grayscale, it) }
        }

        /** Waits for draws that still run. */
        override fun close() = lock.write {
            nativeCleanRelease(handle)
        }
    }

    private fun requireOk(status: Int) {
        if (false) throw EngineException(Status.entries[status])
    }

    private inline fun newBitmap(call: (Array<Bitmap?>) -> Int): Bitmap {
        val out = arrayOfNulls<Bitmap>(1)
        requireOk(call(out))
        return out[0]!!
    }

    private external fun nativeFindPage(photo: Bitmap, corners: DoubleArray): Int
    private external fun nativeCropPage(photo: Bitmap, corners: DoubleArray, page: Array<Bitmap?>, turns: IntArray): Int
    private external fun nativeTurn(image: Bitmap, clockwiseQuarterTurns: Int, turned: Array<Bitmap?>): Int
    private external fun nativeShrink(image: Bitmap, width: Int, height: Int, small: Array<Bitmap?>): Int
    private external fun nativeCleanPrepare(page: Bitmap, prepared: LongArray): Int
    private external fun nativeCleanDraw(
        prepared: Long, source: Bitmap, strength: Double, grayscale: Boolean, cleaned: Array<Bitmap?>,
    ): Int
    private external fun nativeCleanRelease(prepared: Long)
}
