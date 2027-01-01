package com.juan23.freedocscanner.storage

import java.io.File
import java.io.IOException

/** Renames in the same folder. Refuses to replace an existing file. */
internal fun File.publishAs(name: String) {
    val destination = resolveSibling(name)
    if (destination.exists() || !renameTo(destination)) throw IOException("Could not rename ${this.name} to $name")
}

internal fun File.remove() {
    val removed = if (isDirectory) deleteRecursively() else delete()
    if (!removed) throw IOException("Could not delete $name")
}

internal fun File.createFolder() {
    if (!isDirectory && !mkdirs()) throw IOException("Could not create $name")
}

// An unreadable folder must not pass for an empty one: a new capture would then delete the saved draft.
internal fun File.entries(): List<File> = listFiles()?.toList() ?: throw IOException("Could not list $name")
