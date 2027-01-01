package com.juan23.freedocscanner.engine

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.IntSize
import com.juan23.freedocscanner.FilterPreview
import com.juan23.freedocscanner.FilterPreviews
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import java.io.File
import kotlin.math.roundToInt

/** Draws previews with the engine that saves the pages, so that both look the same. */
class EnginePreviews : FilterPreviews {
    override fun open(original: File, shownSize: IntSize): FilterPreview = withinMemory {
        Jpeg.pixels(original.readBytes()).use { page ->
            page.shrinkToFit(shownSize).closedOnFailure { PagePreview(it, CleanPage(page)) }
        }
    }

    private fun Pixels.shrinkToFit(shown: IntSize): Pixels {
        val scale = minOf(1f, shown.width.toFloat() / width, shown.height.toFloat() / height)
        return shrink((width * scale).roundToInt().coerceAtLeast(1), (height * scale).roundToInt().coerceAtLeast(1))
    }
}

private class PagePreview(private val page: Pixels, private val clean: CleanPage) : FilterPreview {
    override fun draw(filter: Filter): ImageBitmap = withinMemory {
        val picture =
            if (filter.kind == FilterKind.ORIGINAL) page.toBitmap()
            else clean.draw(page, filter).use { it.toBitmap() }
        picture.asImageBitmap()
    }

    override fun close() {
        clean.close()
        page.close()
    }
}
