package com.juan23.freedocscanner.scan

/** True when the phone had no space left. Android gives the reason only in the text of the error. */
val Throwable.isStorageFull: Boolean
    get() = generateSequence(this) { it.cause }.any { "No space left on device" in it.message.orEmpty() }
