package com.juan23.freedocscanner.capture

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class PhotoFrameTest {
    private val wide = PhotoFrame(photoWidth = 2000, photoHeight = 1000, Rect(0f, 0f, 500f, 500f))
    private val corners = Quad(listOf(Point(0.0, 0.0), Point(2000.0, 0.0), Point(2000.0, 1000.0), Point(0.0, 1000.0)))

    @Test
    fun showsTheWholePhotoInTheMiddleOfTheSpace() {
        assertEquals(0.25f, wide.scale)
        assertEquals(Offset(0f, 125f), wide.topLeft)
        assertEquals(Size(500f, 250f), wide.size)
        assertEquals(Offset(500f, 375f), wide.onScreen(Point(2000.0, 1000.0)))

        val tall = PhotoFrame(photoWidth = 1000, photoHeight = 2000, Rect(0f, 0f, 500f, 500f))
        assertEquals(Offset(125f, 0f), tall.topLeft)
    }

    @Test
    fun aDragMovesTheCornerAsFarAsTheFinger() {
        assertEquals(Point(440.0, 520.0), wide.dragged(Point(400.0, 600.0), by = Offset(10f, -20f)))
    }

    @Test
    fun aFingerTakesTheNearestCornerWithinReach() {
        assertEquals(1, wide.cornerAt(Offset(480f, 140f), corners, reach = 60f))
        assertEquals(2, wide.cornerAt(Offset(480f, 360f), corners, reach = 60f))
        assertNull(wide.cornerAt(Offset(250f, 250f), corners, reach = 60f))
    }

    @Test
    fun aPhotoWithNoSpaceHasNoCornerToTake() {
        val flat = PhotoFrame(photoWidth = 2000, photoHeight = 1000, Rect(0f, 0f, 500f, 0f))

        assertNull(flat.cornerAt(Offset.Zero, corners, reach = 60f))
    }

    @Test
    fun theMagnifierIsAboveTheFinger() {
        assertEquals(Offset(300f, 320f), magnifierCentre(Offset(300f, 400f), Size(600f, 800f), diameter = 100f, fingerGap = 30f, edgeInset = 4f))
    }

    @Test
    fun theMagnifierIsBesideAFingerNearTheTopTowardsTheMiddle() {
        val space = Size(600f, 800f)

        assertEquals(Offset(180f, 54f), magnifierCentre(Offset(100f, 40f), space, diameter = 100f, fingerGap = 30f, edgeInset = 4f))
        assertEquals(Offset(420f, 54f), magnifierCentre(Offset(500f, 40f), space, diameter = 100f, fingerGap = 30f, edgeInset = 4f))
    }
}
