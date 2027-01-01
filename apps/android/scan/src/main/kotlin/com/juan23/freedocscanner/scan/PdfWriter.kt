package com.juan23.freedocscanner.scan

import java.io.File
import java.io.FilterOutputStream
import java.io.OutputStream
import java.util.Locale
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/** Writes one JPEG page at a time, so a long scan does not fill the memory. */
internal class PdfWriter(private val engine: ScanEngine<*>) {
    fun write(pages: List<File>, output: OutputStream, onPage: (Int) -> Unit) {
        val pdf = PdfObjects(output)
        val pagesId = pages.size * OBJECTS_PER_PAGE + 1
        val pageIds = pages.mapIndexed { index, page ->
            onPage(index + 1)
            pdf.addPage(page.readBytes(), pagesId)
        }
        pdf.add("<< /Type /Pages /Kids [${pageIds.joinToString(" ") { "$it 0 R" }}] /Count ${pages.size} >>")
        pdf.finish(catalogId = pdf.add("<< /Type /Catalog /Pages $pagesId 0 R >>"))
    }

    private fun PdfObjects.addPage(original: ByteArray, pagesId: Int): Int {
        val size = JpegSize.of(original)
        val paper = Paper.fitting(size)
        val scale = min(paper.widthInPoints / size.width, paper.heightInPoints / size.height)
        val width = size.width * scale
        val height = size.height * scale
        val jpeg = withoutExtraSharpness(original, size, width)
        val image = JpegSize.of(jpeg)

        val imageId = addStream(
            "/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} " +
                "/BitsPerComponent 8 /ColorSpace /${if (image.isGray) "DeviceGray" else "DeviceRGB"} /Filter /DCTDecode",
            jpeg,
        )
        val left = (paper.widthInPoints - width) / 2
        val bottom = (paper.heightInPoints - height) / 2
        val drawing = "q\n${width.pdf} 0 0 ${height.pdf} ${left.pdf} ${bottom.pdf} cm\n/Im0 Do\nQ"
        val drawingId = addStream("", drawing.toByteArray(Charsets.US_ASCII))
        return add(
            "<< /Type /Page /Parent $pagesId 0 R /MediaBox [0 0 ${paper.widthInPoints.pdf} ${paper.heightInPoints.pdf}] " +
                "/Resources << /XObject << /Im0 $imageId 0 R >> >> /Contents $drawingId 0 R >>",
        )
    }

    private fun withoutExtraSharpness(jpeg: ByteArray, size: JpegSize, widthInPoints: Double): ByteArray {
        val maxWidth = (widthInPoints / POINTS_PER_INCH * MAX_DOTS_PER_INCH).roundToInt()
        if (size.width <= maxWidth * SHRINK_MARGIN) return jpeg
        return engine.shrink(jpeg, maxWidth, (size.height * maxWidth.toDouble() / size.width).roundToInt())
    }

    private companion object {
        const val OBJECTS_PER_PAGE = 3
        const val POINTS_PER_INCH = 72

        // 150 dots for each inch makes the strokes of small Chinese text soft.
        const val MAX_DOTS_PER_INCH = 250

        // A page just above the limit loses quality in a second JPEG pass and saves almost no space.
        const val SHRINK_MARGIN = 1.05
    }
}

private class Paper(val widthInPoints: Double, val heightInPoints: Double) {
    companion object {
        private const val A4_SHORT = 595.28
        private const val A4_LONG = 841.89

        fun fitting(picture: JpegSize): Paper = when {
            // A receipt on one A4 page is too small to read.
            picture.height > 2 * picture.width -> Paper(A4_SHORT, A4_SHORT * picture.height / picture.width)
            picture.height >= picture.width -> Paper(A4_SHORT, A4_LONG)
            else -> Paper(A4_LONG, A4_SHORT)
        }
    }
}

/** Numbers the objects from 1 and keeps their places for the table at the end of the file. */
private class PdfObjects(output: OutputStream) {
    private val output = CountingOutput(output)
    private val offsets = mutableListOf<Long>()

    init {
        // The bytes above 127 tell other programs that the file is not text.
        this.output.write("%PDF-1.7\n%âãÏÓ\n".toByteArray(Charsets.ISO_8859_1))
    }

    fun add(content: String): Int = addObject { write(content) }

    fun addStream(properties: String, bytes: ByteArray): Int = addObject {
        write("<< $properties /Length ${bytes.size} >>\nstream\n")
        output.write(bytes)
        write("\nendstream")
    }

    fun finish(catalogId: Int) {
        val tableOffset = output.count
        write("xref\n0 ${offsets.size + 1}\n0000000000 65535 f \n")
        offsets.forEach { write("${it.toString().padStart(10, '0')} 00000 n \n") }
        write("trailer\n<< /Size ${offsets.size + 1} /Root $catalogId 0 R >>\nstartxref\n$tableOffset\n%%EOF\n")
    }

    private fun addObject(writeContent: () -> Unit): Int {
        offsets += output.count
        write("${offsets.size} 0 obj\n")
        writeContent()
        write("\nendobj\n")
        return offsets.size
    }

    private fun write(text: String) = output.write(text.toByteArray(Charsets.US_ASCII))
}

private class CountingOutput(output: OutputStream) : FilterOutputStream(output) {
    var count = 0L
        private set

    override fun write(byte: Int) {
        out.write(byte)
        count++
    }

    override fun write(bytes: ByteArray, offset: Int, length: Int) {
        out.write(bytes, offset, length)
        count += length
    }
}

/** PDF has no exponent form, and the phone's language must not change the decimal point. */
private val Double.pdf: String
    get() = if (abs(this) < 1e-4) "0" else String.format(Locale.ROOT, "%.4f", this).trimEnd('0').trimEnd('.')
