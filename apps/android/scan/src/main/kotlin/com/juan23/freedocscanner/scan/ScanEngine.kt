package com.juan23.freedocscanner.scan

import java.io.File

/**
 * The image work. Calls block, and throw when a file is not a readable picture or memory runs out.
 * [P] lets the screens draw the photo that the engine already decoded.
 */
interface ScanEngine<out P : Photo> {
    fun open(photo: File): P

    /** Writes the picture with [filter], which is never Original. */
    fun clean(original: File, filter: Filter, destination: File)

    fun turn(jpeg: ByteArray, clockwiseQuarterTurns: Int): ByteArray

    fun shrink(jpeg: ByteArray, width: Int, height: Int): ByteArray
}

/** A decoded photo. Only one is in memory at a time. */
interface Photo : AutoCloseable {
    val width: Int
    val height: Int

    /** The whole photo's corners when no page stands out. */
    fun findPage(): Quad

    /** Writes the straightened, upright page as a JPEG. */
    fun crop(corners: Quad, destination: File)

    override fun close()
}
