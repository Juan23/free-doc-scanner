package com.juan23.freedocscanner.capture

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad
import kotlin.math.min

/** Where the whole photo sits in the [space] that corner review gives it. Screen lengths are in pixels. */
internal class PhotoFrame(photoWidth: Int, photoHeight: Int, space: Rect) {
    val scale: Float = min(space.width / photoWidth, space.height / photoHeight).coerceAtLeast(0f)

    val size: Size = Size(photoWidth * scale, photoHeight * scale)

    val topLeft: Offset = space.center - Offset(size.width, size.height) / 2f

    fun onScreen(point: Point): Offset = topLeft + Offset(point.x.toFloat(), point.y.toFloat()) * scale

    /** The corner after a drag of [by] on the screen, which keeps the corner under the finger that grabbed it. */
    fun dragged(corner: Point, by: Offset): Point = Point(corner.x + by.x / scale, corner.y + by.y / scale)

    /** The corner that a finger within [reach] of it takes, or null. */
    fun cornerAt(finger: Offset, corners: Quad, reach: Float): Int? {
        if (scale <= 0f) return null
        val distances = corners.corners.map { (onScreen(it) - finger).getDistance() }
        return distances.indices.minBy(distances::get).takeIf { distances[it] < reach }
    }
}

/**
 * The centre of the magnifier: above the finger, or beside it towards the middle when there is no room above.
 * It stays [edgeInset] inside [space].
 */
internal fun magnifierCentre(finger: Offset, space: Size, diameter: Float, fingerGap: Float, edgeInset: Float): Offset {
    val nearest = edgeInset + diameter / 2
    val away = diameter / 2 + fingerGap
    val hasRoomAbove = finger.y - away >= nearest
    val beside = if (finger.x < space.width / 2) away else -away
    val x = if (hasRoomAbove) finger.x else finger.x + beside
    val y = if (hasRoomAbove) finger.y - away else finger.y
    return Offset(
        x.coerceIn(nearest, (space.width - nearest).coerceAtLeast(nearest)),
        y.coerceIn(nearest, (space.height - nearest).coerceAtLeast(nearest)),
    )
}
