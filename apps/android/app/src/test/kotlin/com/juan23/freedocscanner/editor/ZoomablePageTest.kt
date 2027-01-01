package com.juan23.freedocscanner.editor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h800dp-160dpi")
class ZoomablePageTest {
    @get:Rule val rule = createComposeRule()

    private var zoom by mutableStateOf(PageZoom())
    private var isHeld = false

    private fun show() {
        rule.setContent { ZoomablePage(zoom, { zoom = it }, onHoldChange = { isHeld = it }, Modifier.size(200.dp).testTag("page")) { Box(Modifier.size(200.dp)) } }
    }

    @Test
    fun `a dragged page stays where the finger leaves it`() {
        show()
        rule.onNodeWithTag("page").performTouchInput { doubleClick() }
        rule.onNodeWithTag("page").performTouchInput {
            down(center)
            moveBy(Offset(40f, 30f))
            up()
        }
        assertEquals(PageZoom(PageZoom.DOUBLE_TAP_SCALE, Offset(40f, 30f)), zoom)
    }

    @Test
    fun `a pinched page stays when the fingers lift one after the other`() {
        show()
        rule.onNodeWithTag("page").performTouchInput {
            down(0, center - Offset(20f, 0f))
            down(1, center + Offset(20f, 0f))
            updatePointerTo(0, center - Offset(40f, 0f))
            updatePointerTo(1, center + Offset(40f, 0f))
            move()
            up(0)
            up(1)
        }
        assertEquals(PageZoom(2f, Offset.Zero), zoom)
    }

    @Test
    fun `a page pinched back to almost its own size fits its space again`() {
        zoom = PageZoom(2f, Offset(30f, 0f))
        show()
        rule.onNodeWithTag("page").performTouchInput {
            down(0, center - Offset(52f, 0f))
            down(1, center + Offset(52f, 0f))
            updatePointerTo(0, center - Offset(28f, 0f))
            updatePointerTo(1, center + Offset(28f, 0f))
            move()
        }
        rule.runOnIdle { assertEquals(1.08f, zoom.scale, absoluteTolerance = 0.01f) }

        rule.onNodeWithTag("page").performTouchInput {
            up(0)
            up(1)
        }
        rule.runOnIdle { assertEquals(PageZoom(), zoom) }
    }

    @Test
    fun `the last step of a pinch counts when the fingers lift in the same frame`() {
        zoom = PageZoom(2f)
        show()
        rule.onNodeWithTag("page").performTouchInput {
            down(0, center - Offset(52f, 0f))
            down(1, center + Offset(52f, 0f))
            updatePointerTo(0, center - Offset(40f, 0f))
            updatePointerTo(1, center + Offset(40f, 0f))
            move()
            updatePointerTo(0, center - Offset(28f, 0f))
            updatePointerTo(1, center + Offset(28f, 0f))
            move()
            up(0)
            up(1)
        }
        rule.runOnIdle { assertEquals(PageZoom(), zoom) }
    }

    @Test
    fun `a double tap moves to the new size`() {
        show()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("page").performTouchInput { doubleClick() }

        val sizes = List(30) {
            rule.mainClock.advanceTimeByFrame()
            zoom.scale
        }
        assertTrue(sizes.any { it > 1f && it < PageZoom.DOUBLE_TAP_SCALE }, "sizes $sizes")
        assertEquals(PageZoom.DOUBLE_TAP_SCALE, sizes.last())
    }

    @Test
    fun `a slow drag of a zoomed page is not a hold`() {
        show()
        rule.onNodeWithTag("page").performTouchInput { doubleClick() }
        rule.onNodeWithTag("page").performTouchInput {
            down(center)
            moveBy(Offset(20f, 0f))
            advanceEventTime(1_000)
            moveBy(Offset(5f, 0f))
        }
        rule.mainClock.advanceTimeBy(1_000)
        assertEquals(false, isHeld)
    }

    @Test
    fun `a hold ends when the finger lifts`() {
        show()
        rule.onNodeWithTag("page").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        assertEquals(true, isHeld)
        rule.onNodeWithTag("page").performTouchInput { up() }
        assertEquals(false, isHeld)
    }

    @Test
    fun `a finger that shakes on a zoomed page still holds and taps`() {
        show()
        rule.onNodeWithTag("page").performTouchInput { doubleClick() }
        rule.onNodeWithTag("page").performTouchInput {
            down(center)
            moveBy(Offset(2f, 0f))
        }
        rule.mainClock.advanceTimeBy(600)
        assertEquals(true, isHeld)
        rule.onNodeWithTag("page").performTouchInput { up() }
        assertEquals(PageZoom(PageZoom.DOUBLE_TAP_SCALE, Offset.Zero), zoom)

        rule.onNodeWithTag("page").performTouchInput {
            advanceEventTime(1_000)
            repeat(2) {
                down(center)
                moveBy(Offset(2f, 0f))
                up()
                advanceEventTime(100)
            }
        }
        rule.runOnIdle { assertEquals(PageZoom(), zoom) }
    }
}
