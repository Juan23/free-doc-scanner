package com.juan23.freedocscanner.scan

import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import org.apache.pdfbox.Loader
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject
import org.apache.pdfbox.rendering.PDFRenderer
import org.junit.Rule
import org.junit.rules.TemporaryFolder

class PdfWriterTest {
    @get:Rule val folder = TemporaryFolder()
    private val engine = FakeEngine()

    @Test
    fun `an upright page sits in the middle of an A4 page`() = pdfOf(jpegOf(600, 600)).use { pdf ->
        assertEquals("595.28 x 841.89", pdf.getPage(0).size)
        assertEquals(Inked(0..594, 123..718), pdf.inked(0))
    }

    @Test
    fun `a wide page turns the A4 page on its side`() = pdfOf(jpegOf(800, 400)).use { pdf ->
        assertEquals("841.89 x 595.28", pdf.getPage(0).size)
        assertEquals(Inked(0..840, 87..507), pdf.inked(0))
    }

    @Test
    fun `a receipt keeps the A4 width on a taller page`() = pdfOf(jpegOf(200, 800)).use { pdf ->
        assertEquals("595.28 x 2381.12", pdf.getPage(0).size)
    }

    @Test
    fun `pages keep their order, and colour and gray both show`() =
        pdfOf(jpegOf(20, 30), jpegOf(21, 30, BufferedImage.TYPE_BYTE_GRAY), jpegOf(22, 30)).use { pdf ->
            assertEquals(listOf(20, 21, 22), pdf.pages.map { it.picture.width })
            assertEquals(listOf("DeviceRGB", "DeviceGray", "DeviceRGB"), pdf.pages.map { it.picture.colorSpace.name })
            repeat(3) { pdf.inked(it) }
        }

    @Test
    fun `a page near the sharpness limit keeps its exact JPEG`() {
        val jpeg = jpegOf(2170, 2200)
        pdfOf(jpeg).use { pdf ->
            assertContentEquals(jpeg, pdf.getPage(0).picture.cosObject.createRawInputStream().readBytes())
        }
    }

    @Test
    fun `a sharper page shrinks to 250 dots for each inch`() = pdfOf(jpegOf(2171, 2200)).use { pdf ->
        assertEquals(listOf("shrink 2067x2095"), engine.steps)
        assertEquals(2067, pdf.getPage(0).picture.width)
    }

    @Test
    fun `the page count goes up as pages are written`() {
        val seen = mutableListOf<Int>()
        PdfWriter(engine).write(files(jpegOf(20, 30), jpegOf(20, 30)), ByteArrayOutputStream(), seen::add)
        assertEquals(listOf(1, 2), seen)
    }

    @Test
    fun `a cut-off JPEG stops the PDF`() {
        assertFailsWith<IOException> { pdfOf(jpegOf(20, 30).copyOf(100)).close() }
    }

    private fun files(vararg jpegs: ByteArray) = jpegs.map { jpeg -> folder.newFile().apply { writeBytes(jpeg) } }

    private fun pdfOf(vararg jpegs: ByteArray): PDDocument {
        val output = ByteArrayOutputStream()
        PdfWriter(engine).write(files(*jpegs), output) {}
        return Loader.loadPDF(output.toByteArray())
    }

    private val PDPage.size get() = "${mediaBox.width} x ${mediaBox.height}"

    private val PDPage.picture get() = resources.xObjectNames.single().let { resources.getXObject(it) as PDImageXObject }

    private data class Inked(val columns: IntRange, val rows: IntRange)

    /** The black area at one pixel for each point. */
    private fun PDDocument.inked(page: Int): Inked {
        val image = PDFRenderer(this).renderImage(page)
        val columns = (0 until image.width).filter { image.isBlack(it, image.height / 2) }
        val rows = (0 until image.height).filter { image.isBlack(image.width / 2, it) }
        return Inked(columns.first()..columns.last(), rows.first()..rows.last())
    }

    private fun BufferedImage.isBlack(x: Int, y: Int) = getRGB(x, y) and 0xFF < 64
}
