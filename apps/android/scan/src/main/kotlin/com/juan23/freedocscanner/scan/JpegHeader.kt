package com.juan23.freedocscanner.scan

/** One part of a JPEG's header. [kind] is the second byte of its marker, and [start] is where the marker is. */
class JpegPart(val kind: Int, val start: Int) {
    /** Says the size of the picture. */
    val isFrame: Boolean get() = kind in FRAMES

    companion object {
        const val START_OF_IMAGE = 0xD8
        const val END_OF_IMAGE = 0xD9
        const val START_OF_SCAN = 0xDA
        const val EXIF = 0xE1
        private val FRAMES = (0xC0..0xCF) - setOf(0xC4, 0xC8, 0xCC)
    }
}

/** The parts up to the first compressed pixels. Empty when this is not a JPEG, and cut short where the header is damaged. */
fun ByteArray.jpegParts(): Sequence<JpegPart> = sequence {
    if (!hasJpegMarker(0, JpegPart.START_OF_IMAGE)) return@sequence
    var at = 2
    while (at + 3 < size && unsignedByte(at) == MARKER) {
        val kind = unsignedByte(at + 1)
        if (kind == MARKER) {
            at++
            continue
        }
        yield(JpegPart(kind, at))
        if (kind == JpegPart.START_OF_SCAN) break
        at += 2 + unsignedShort(at + 2)
    }
}

fun ByteArray.hasJpegMarker(at: Int, kind: Int): Boolean =
    at + 1 < size && unsignedByte(at) == MARKER && unsignedByte(at + 1) == kind

internal fun ByteArray.unsignedByte(at: Int): Int = this[at].toInt() and 0xFF

internal fun ByteArray.unsignedShort(at: Int): Int = unsignedByte(at) shl 8 or unsignedByte(at + 1)

private const val MARKER = 0xFF
