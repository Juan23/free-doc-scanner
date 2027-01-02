package com.juan23.freedocscanner.scan

import java.io.IOException

/** What a JPEG's header says about its picture. */
internal class JpegSize private constructor(val width: Int, val height: Int, val isGray: Boolean) {
    companion object {
        private const val FRAME_LENGTH = 10

        fun of(jpeg: ByteArray): JpegSize {
            val frame = jpeg.jpegParts().firstOrNull { it.isFrame } ?: throw IOException("Not a JPEG, or its header is damaged")
            if (frame.start + FRAME_LENGTH > jpeg.size) throw IOException("The JPEG is cut off")
            val bits = jpeg.unsignedByte(frame.start + 4)
            val height = jpeg.unsignedShort(frame.start + 5)
            val width = jpeg.unsignedShort(frame.start + 7)
            val channels = jpeg.unsignedByte(frame.start + 9)
            if (bits != 8 || width == 0 || height == 0 || (channels != 1 && channels != 3)) {
                throw IOException("A $width x $height JPEG with $channels channels of $bits bits")
            }
            return JpegSize(width, height, isGray = channels == 1)
        }
    }
}
