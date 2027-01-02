package com.juan23.freedocscanner.scan

/** True when the phone had no space left. Android gives the reason only in the text of the error. */
val Throwable.isStorageFull: Boolean
    get() = generateSequence(this) { it.cause }.any { error -> FULL_TEXTS.any { it in error.message.orEmpty() } }

/** From the file system, and from the database of the shared folders. */
private val FULL_TEXTS = listOf("ENOSPC", "No space left on device", "database or disk is full")
