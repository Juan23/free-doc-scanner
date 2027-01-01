package com.juan23.freedocscanner.editor

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.center
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.util.lerp

/**
 * How far a page is zoomed in its space. [offset] moves the page's centre away from the centre of the space,
 * in pixels.
 */
internal data class PageZoom(val scale: Float = 1f, val offset: Offset = Offset.Zero) {
    val isZoomed: Boolean get() = scale > 1f

    /** Two fingers around [centroid] that spread by [zoom] and move by [pan]. The page never leaves an empty edge. */
    fun pinched(centroid: Offset, pan: Offset, zoom: Float, space: Size): PageZoom {
        val zoomed = (scale * zoom).coerceIn(1f, MAX_SCALE)
        val growth = zoomed / scale
        val moved = (centroid - space.center) * (1 - growth) + offset * growth + pan
        val furthest = Offset(space.width, space.height) * ((zoomed - 1) / 2)
        return PageZoom(zoomed, Offset(moved.x.coerceIn(-furthest.x, furthest.x), moved.y.coerceIn(-furthest.y, furthest.y)))
    }

    /** Zooms in on the place of the tap, or back out. */
    fun doubleTapped(at: Offset, space: Size): PageZoom =
        if (isZoomed) PageZoom() else pinched(at, Offset.Zero, DOUBLE_TAP_SCALE, space)

    /** Where the page rests once the fingers lift. Almost its own size counts as its own size, so that a swipe turns the page. */
    fun settled(): PageZoom = if (scale < SMALLEST_ZOOM) PageZoom() else this

    /** The zoom on the way to [end], which is there at a [fraction] of 1. */
    fun towards(end: PageZoom, fraction: Float): PageZoom =
        if (fraction == 1f) end else PageZoom(lerp(scale, end.scale, fraction), lerp(offset, end.offset, fraction))

    companion object {
        private const val SMALLEST_ZOOM = 1.1f
        const val MAX_SCALE = 5f
        const val DOUBLE_TAP_SCALE = 2.5f
    }
}
