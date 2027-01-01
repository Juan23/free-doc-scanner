package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.abs

internal const val DESK = 0xFF3A3230.toInt()
internal const val PAPER = 0xFFE6E2DA.toInt()
internal const val WHITE = 0xFFFFFFFF.toInt()
internal const val INK = 0xFF202020.toInt()
internal const val FADED_INK = 0xFF646464.toInt()
internal const val STAMP = 0xFFC02020.toInt()

internal fun drawing(width: Int, height: Int, background: Int, draw: Canvas.() -> Unit = {}): Bitmap =
    Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
        Canvas(it).apply { drawColor(background) }.draw()
    }

internal fun Canvas.fill(left: Int, top: Int, right: Int, bottom: Int, colour: Int) =
    drawRect(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat(), paint(colour))

internal fun Canvas.fill(quad: Quad, colour: Int) {
    val outline = Path().apply {
        val corners = quad.corners.map { it.x.toFloat() to it.y.toFloat() }
        corners.last().let { (x, y) -> moveTo(x, y) }
        corners.forEach { (x, y) -> lineTo(x, y) }
    }
    drawPath(outline, paint(colour).apply { isAntiAlias = true })
}

private fun paint(colour: Int) = Paint().apply { color = colour }

internal fun quad(vararg corners: Pair<Int, Int>) = Quad(corners.map { (x, y) -> Point(x.toDouble(), y.toDouble()) })

internal fun Bitmap.jpeg(): ByteArray =
    ByteArrayOutputStream().also { check(compress(Bitmap.CompressFormat.JPEG, 95, it)) }.toByteArray()

internal fun Bitmap.saveTo(file: File): File = file.also { it.writeBytes(jpeg()) }

internal fun ByteArray.picture(): Bitmap = checkNotNull(BitmapFactory.decodeByteArray(this, 0, size)) { "No picture" }

internal fun read(jpeg: File): Bitmap = jpeg.readBytes().picture()

internal fun assertColour(expected: Int, actual: Int, tolerance: Int = 12) {
    val channels = listOf(Color::red, Color::green, Color::blue)
    check(channels.all { abs(it(expected) - it(actual)) <= tolerance }) {
        "Expected about #%06X but was #%06X".format(expected and 0xFFFFFF, actual and 0xFFFFFF)
    }
}

/** A4 paper with lines of text and a red stamp in its top left corner. */
internal fun textPage(): Bitmap = drawing(PAGE_WIDTH, PAGE_HEIGHT, PAPER) {
    fill(60, 60, 160, 160, STAMP)
    val text = Paint().apply {
        color = INK
        textSize = 30f
        isAntiAlias = true
    }
    repeat(34) { line -> drawText(SENTENCES[line % SENTENCES.size], 90f, 250f + 42 * line, text) }
}

internal const val PAGE_WIDTH = 1240
internal const val PAGE_HEIGHT = 1754

private val SENTENCES = listOf(
    "The young man had a dog. He came by on the train. It was late and it was dark.",
    "She told him about the apple pie. He had some too. They paid and left the place.",
    "Our roof is old. It lets the rain in. Please help. The bill is at the end of it.",
    "My sister looked after the garden. It is in bloom. We gave her a hat and a pen.",
)
