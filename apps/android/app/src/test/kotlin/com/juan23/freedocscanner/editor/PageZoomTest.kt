package com.juan23.freedocscanner.editor

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import kotlin.test.Test
import kotlin.test.assertEquals

class PageZoomTest {
    private val space = Size(400f, 800f)
    private val centre = Offset(200f, 400f)

    /** The place in the space where a point of the unzoomed page is drawn. */
    private fun PageZoom.drawn(point: Offset) = centre + offset + (point - centre) * scale

    @Test
    fun aPinchKeepsThePageUnderTheFingers() {
        val fingers = Offset(300f, 500f)

        val zoomed = PageZoom().pinched(fingers, pan = Offset.Zero, zoom = 2f, space)

        assertEquals(2f, zoomed.scale)
        assertEquals(fingers, zoomed.drawn(fingers))
    }

    @Test
    fun aZoomedPageNeverLeavesAnEmptyEdge() {
        val zoomed = PageZoom(scale = 2f).pinched(centre, pan = Offset(1000f, -1000f), zoom = 1f, space)

        assertEquals(Offset(200f, -400f), zoomed.offset)
    }

    @Test
    fun thePageIsNeverSmallerThanItsSpaceOrLargerThanTheLimit() {
        assertEquals(PageZoom(), PageZoom(scale = 1.5f, Offset(50f, 0f)).pinched(centre, Offset.Zero, zoom = 0.1f, space))
        assertEquals(PageZoom.MAX_SCALE, PageZoom(scale = 4f).pinched(centre, Offset.Zero, zoom = 3f, space).scale)
    }

    @Test
    fun aDoubleTapZoomsInOnThatPlaceAndTheNextOneZoomsOut() {
        val tap = Offset(250f, 300f)

        val zoomed = PageZoom().doubleTapped(tap, space)

        assertEquals(PageZoom.DOUBLE_TAP_SCALE, zoomed.scale)
        assertEquals(tap, zoomed.drawn(tap))
        assertEquals(PageZoom(), zoomed.doubleTapped(tap, space))
    }
}
