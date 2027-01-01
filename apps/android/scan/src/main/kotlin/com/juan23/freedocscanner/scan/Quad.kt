package com.juan23.freedocscanner.scan

import kotlinx.serialization.Serializable

/** A place in a photo, in photo pixels. */
@Serializable
data class Point(val x: Double, val y: Double)

/** Page corners, clockwise from the top left. */
data class Quad(val corners: List<Point>) {
    init {
        require(corners.size == CORNERS) { "A page has $CORNERS corners, not ${corners.size}" }
    }

    /** False for a page that is mirrored, twisted or flat. */
    fun isConvex(): Boolean {
        val turns = corners.indices.map { i ->
            val (a, b, c) = List(3) { corners[(i + it) % CORNERS] }
            (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
        }
        return turns.all { it > 0 } || turns.all { it < 0 }
    }

    /** Moves one corner inside the photo. A move that would twist the page changes nothing. */
    fun withCorner(index: Int, to: Point, photoWidth: Int, photoHeight: Int): Quad {
        val inside = Point(to.x.coerceIn(0.0, photoWidth.toDouble()), to.y.coerceIn(0.0, photoHeight.toDouble()))
        val moved = Quad(corners.toMutableList().also { it[index] = inside })
        return if (moved.isConvex()) moved else this
    }

    private companion object {
        const val CORNERS = 4
    }
}
