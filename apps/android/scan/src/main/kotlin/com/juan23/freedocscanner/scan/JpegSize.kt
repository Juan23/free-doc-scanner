package com.juan23.freedocscanner.scan

import java.io.DataInputStream
import java.io.EOFException
import java.io.IOException

/** What a JPEG's header says about its picture. */
internal class JpegSize private constructor(val width: Int, val height: Int, val isGray: Boolean) {
    companion object {
        private const val START_OF_IMAGE = 0xFFD8
        private const val MARKER = 0xFF
        private const val START_OF_SCAN = 0xDA
        private val FRAMES = (0xC0..0xCF) - setOf(0xC4, 0xC8, 0xCC)

        fun of(jpeg: ByteArray): JpegSize = try {
            read(DataInputStream(jpeg.inputStream()))
        } catch (error: EOFException) {
            throw IOException("The JPEG is cut off", error)
        }

        private fun read(header: DataInputStream): JpegSize {
            if (header.readUnsignedShort() != START_OF_IMAGE) throw IOException("Not a JPEG")
            while (true) {
                val kind = header.readMarker()
                val length = header.readUnsignedShort() - Short.SIZE_BYTES
                if (kind in FRAMES) return header.readFrame()
                if (kind == START_OF_SCAN) throw IOException("The JPEG has no size")
                if (header.skipBytes(length) < length) throw EOFException()
            }
        }

        private fun DataInputStream.readMarker(): Int {
            if (readUnsignedByte() != MARKER) throw IOException("The JPEG header is damaged")
            var kind = readUnsignedByte()
            while (kind == MARKER) kind = readUnsignedByte()
            return kind
        }

        private fun DataInputStream.readFrame(): JpegSize {
            val bits = readUnsignedByte()
            val height = readUnsignedShort()
            val width = readUnsignedShort()
            val channels = readUnsignedByte()
            if (bits != 8 || width == 0 || height == 0 || (channels != 1 && channels != 3)) {
                throw IOException("A $width x $height JPEG with $channels channels of $bits bits")
            }
            return JpegSize(width, height, isGray = channels == 1)
        }
    }
}
