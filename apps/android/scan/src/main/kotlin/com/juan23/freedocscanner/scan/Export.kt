package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException

/** The save failed, and the PDF that the chosen file had before is gone. */
class OldPdfLost(cause: Exception) : IOException(cause)

/** The PDF file that the user chose. Calls block. */
interface PdfTarget {
    /** Takes [pdf], which can be gone afterwards. A failure brings the old content back, or throws [OldPdfLost]. */
    fun replaceWith(pdf: File)

    /** Removes the new file that the system made for a PDF that failed. */
    fun deleteIfEmpty()
}

fun interface Gallery {
    /** Blocks until the picture is there, and throws when it is not. */
    fun add(jpeg: File, fileName: String)
}

private val RESERVED_IN_FILE_NAMES = Regex("""[<>:"/\\|?*%#\p{Cc}]""")

/** The name for exported files, without an extension. */
val Scan.exportName: String
    get() = name.trim().replace(RESERVED_IN_FILE_NAMES, "-").trimEnd('.', ' ').ifEmpty { "Scan" }
