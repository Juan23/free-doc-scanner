package com.juan23.freedocscanner.engine

import java.io.IOException
import java.nio.ByteBuffer

/**
 * The C++ functions of `jni.cpp`. A `Long` is the address of a native object.
 * They throw OutOfMemoryError, or a RuntimeException when the engine refuses the work.
 */
internal object NativeEngine {
    init {
        System.loadLibrary("fds_jni")
    }

    external fun newPixels(width: Int, height: Int): Long
    external fun freePixels(pixels: Long)
    external fun width(pixels: Long): Int
    external fun height(pixels: Long): Int

    /** The pixels themselves, not a copy. They end with [freePixels]. */
    external fun bytes(pixels: Long): ByteBuffer

    /** Fills [corners] with x and y of each corner, clockwise from the top left. */
    external fun findPage(photo: Long, corners: DoubleArray)

    /** Puts the clockwise quarter turns that the page got in [turns]. */
    external fun cropPage(photo: Long, corners: DoubleArray, turns: IntArray): Long
    external fun turn(pixels: Long, clockwiseQuarterTurns: Int): Long
    external fun shrink(pixels: Long, width: Int, height: Int): Long

    external fun prepareClean(page: Long): Long
    external fun freeClean(prepared: Long)
    external fun drawClean(prepared: Long, source: Long, strength: Double, isGrayscale: Boolean): Long
}

/** A native object that is freed once: at [close], or when the last call that uses it returns. */
internal class NativeHandle(private val address: Long, private val free: (Long) -> Unit) : AutoCloseable {
    private var users = 0
    private var isClosed = false

    fun <T> use(work: (Long) -> T): T {
        synchronized(this) {
            check(!isClosed) { "Already closed" }
            users++
        }
        try {
            return work(address)
        } finally {
            if (synchronized(this) { --users == 0 && isClosed }) free(address)
        }
    }

    override fun close() {
        val isLast = synchronized(this) {
            if (isClosed) return
            isClosed = true
            users == 0
        }
        if (isLast) free(address)
    }
}

/** Gives the object to [work], and closes it when that fails. */
internal inline fun <C : AutoCloseable, T> C.closedOnFailure(work: (C) -> T): T =
    try {
        work(this)
    } catch (error: Throwable) {
        close()
        throw error
    }

/** The app's core handles exceptions only, and too little memory for a large photo is one that it can report. */
internal inline fun <T> withinMemory(work: () -> T): T =
    try {
        work()
    } catch (error: OutOfMemoryError) {
        throw IOException("Too little memory for the picture", error)
    }
