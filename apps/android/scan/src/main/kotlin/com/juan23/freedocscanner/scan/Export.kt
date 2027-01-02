package com.juan23.freedocscanner.scan

import java.io.File

/** Starts the names of the PDF files in the cache, which a stopped app leaves there. */
const val CACHED_PDF_PREFIX = "pdf"

/** The PDF file that the user chose. Calls block. */
interface PdfTarget {
    /** A failure brings the old content back. */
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
