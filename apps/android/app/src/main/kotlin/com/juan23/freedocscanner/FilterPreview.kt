package com.juan23.freedocscanner

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.IntSize
import com.juan23.freedocscanner.scan.Filter
import java.io.File

/** Shows a page with any filter before it is applied. */
fun interface FilterPreviews {
    /** Decodes and analyses [original] once. Blocks for about a second, and throws when the file is damaged. */
    fun open(original: File, shownSize: IntSize): FilterPreview
}

interface FilterPreview : AutoCloseable {
    /** Blocks for a few hundredths of a second. */
    fun draw(filter: Filter): ImageBitmap

    override fun close()
}
