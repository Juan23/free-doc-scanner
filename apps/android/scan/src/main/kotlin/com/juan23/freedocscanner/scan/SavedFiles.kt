package com.juan23.freedocscanner.scan

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import kotlinx.serialization.json.Json

/** Reads files of older versions, which can hold more fields. */
internal val savedJson = Json { ignoreUnknownKeys = true }

/** Returns after the bytes are on the disk, so that a later rename never publishes an empty file. */
internal fun File.writeToDisk(write: (OutputStream) -> Unit) {
    FileOutputStream(this).use { stream ->
        write(stream)
        stream.fd.sync()
    }
}

internal fun File.syncToDisk() = FileOutputStream(this, true).use { it.fd.sync() }

/** Replaces [target] in one step: a reader sees the old file or the new one. */
internal fun File.publishAs(target: File) {
    if (!renameTo(target)) throw IOException("Could not rename $name to ${target.name}")
}

internal fun File.publishText(text: String) {
    val part = File("$path.part")
    part.writeToDisk { it.write(text.toByteArray()) }
    part.publishAs(this)
}

internal fun File.createFolder() {
    if (!isDirectory && !mkdirs() && !isDirectory) throw IOException("Could not create folder $name")
}
