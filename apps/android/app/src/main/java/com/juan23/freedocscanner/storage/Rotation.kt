package com.juan23.freedocscanner.storage

import java.io.File
import java.io.IOException

/** Turns a JPEG clockwise by 1-3 quarter turns and encodes it again. */
typealias TurnJpeg = (jpeg: ByteArray, quarterTurns: Int) -> ByteArray

private class RotationSources(val page: ByteArray, val original: ByteArray?)

private data class FileVersion(val path: String, val modified: Long, val size: Long)

private class LastTurn(val versions: List<FileVersion>, val turns: Int, val sources: RotationSources)

/** Keeps the starting JPEGs of one page, so that consecutive turns lose no quality and four turns restore them. */
class RotationSession {
    private var last: LastTurn? = null

    /** Finishes a pending turn or turns the stored page and its original together. */
    fun rotatePage(page: File, quarterTurns: Int, turn: TurnJpeg) {
        val step = quarterTurns.mod(4)
        if (step == 0) return
        val previous = last
        last = null
        if (rotationMarker(page).isFile) {
            recoverPageRotation(page)
            return
        }
        val original = originalOf(page).takeIf { it != page && it.isFile }
        val current = previous?.takeIf { it.versions == versionsOf(page, original) }
        val sources = current?.sources ?: readSources(page, original)
        val turns = ((current?.turns ?: 0) + step) % 4
        writeRotation(page, original, sources) { jpeg -> if (turns == 0) jpeg else turn(jpeg, turns) }
        last = LastTurn(versionsOf(page, original), turns, sources)
    }
}

private fun versionsOf(page: File, original: File?) =
    listOfNotNull(page, original).map { FileVersion(it.path, it.lastModified(), it.length()) }

private fun readSources(page: File, original: File?): RotationSources {
    val pageBytes = page.readBytes()
    val originalBytes = original?.readBytes()
    return RotationSources(pageBytes, if (originalBytes.contentEquals(pageBytes)) pageBytes else originalBytes)
}

private fun stage(file: File, jpeg: ByteArray) {
    if (jpeg.isEmpty()) throw IOException("could not encode page")
    replacementOf(file).writeBytes(jpeg)
}

private fun writeRotation(page: File, original: File?, sources: RotationSources, turned: (ByteArray) -> ByteArray) {
    val marker = rotationMarker(page)
    try {
        val turnedOriginal = sources.original?.let(turned)
        if (original != null && turnedOriginal != null) stage(original, turnedOriginal)
        stage(page, if (turnedOriginal != null && sources.original === sources.page) turnedOriginal else turned(sources.page))

        // Publish only after both .tmp files are written, so a read or encode error leaves the pair as it was.
        if (original != null) {
            if (!marker.createNewFile()) throw IOException("Could not create ${marker.name}")
            publishPageReplacement(replacementOf(original), original)
        }
        publishPageReplacement(replacementOf(page), page)
        if (original != null) marker.remove()
    } catch (error: Exception) {
        if (original != null && marker.isFile) {
            // Once the original has changed, retry publication: a half-turned pair can't be undone.
            val originalChanged = !(original.isFile && replacementOf(original).isFile)
            if (originalChanged && finishesRotation(page)) return
            throw error
        }
        // Keep a .tmp whose target is already gone so listing puts the complete replacement back.
        for (target in listOfNotNull(original, page)) if (target.isFile) replacementOf(target).delete()
        throw error
    }
}

private fun finishesRotation(page: File): Boolean = try {
    recoverPageRotation(page)
    true
} catch (_: IOException) {
    false
}
