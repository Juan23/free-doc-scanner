package com.juan23.freedocscanner.scan

import java.io.File
import java.io.OutputStream

/** The PDF file that the user chose. Calls block. */
interface PdfTarget {
    fun open(): OutputStream

    /** Removes the incomplete file after a failure. */
    fun delete()
}

/** The phone's gallery. */
fun interface Gallery {
    /** Blocks until the picture is there, and throws when it is not. */
    fun add(jpeg: File, fileName: String)
}

private val RESERVED_IN_FILE_NAMES = Regex("""[<>:"/\\|?*%#\p{Cc}]""")

/** The name for exported files, without an extension. */
val Scan.exportName: String
    get() = name.trim().replace(RESERVED_IN_FILE_NAMES, "-").trimEnd('.', ' ').ifEmpty { "Scan" }
