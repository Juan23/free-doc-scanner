package com.juan23.freedocscanner.engine

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import androidx.exifinterface.media.ExifInterface
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.Quad
import com.juan23.freedocscanner.scan.isStorageFull
import java.io.File
import java.io.IOException
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PhoneEngineTest {
    @get:Rule val hostEngine = HostEngine()

    @get:Rule val folder = TemporaryFolder()

    private val engine = PhoneEngine()
    private val wholePage = quad(0 to 0, PAGE_WIDTH to 0, PAGE_WIDTH to PAGE_HEIGHT, 0 to PAGE_HEIGHT)

    @Test
    fun `a page that does not fit on the phone fails with the reason of the phone`() {
        val fullDisk = File("/dev/full")
        assumeTrue("Only Linux has a disk that is always full", fullDisk.exists())
        val photo = textPage().saveTo(folder.newFile())

        val error = assertFailsWith<IOException> { engine.clean(photo, Filter(FilterKind.CLEAN, 0.5), fullDisk) }

        assertTrue(error.isStorageFull)
    }

    @Test
    fun `finds a page on a dark desk`() {
        val page = quad(210 to 190, 940 to 230, 980 to 1390, 170 to 1350)
        val photo = drawing(1200, 1600, DESK) { fill(page, PAPER) }.saveTo(folder.newFile())

        val found = engine.open(photo).use { it.findPage() }

        assertNear(page, found)
    }

    @Test
    fun `crops a page that lies on its side to an upright page`() {
        val photo = drawing(2000, 1500, DESK) {
            translate(1880f, 130f)
            rotate(90f)
            drawBitmap(textPage(), 0f, 0f, null)
        }.saveTo(folder.newFile())
        val corners = quad(126 to 130, 1880 to 130, 1880 to 1370, 126 to 1370)
        val destination = folder.newFile()

        engine.open(photo).use { it.crop(corners, destination) }

        val page = read(destination)
        assertEquals(PAGE_WIDTH, page.width, absoluteTolerance = 20)
        assertEquals(PAGE_HEIGHT, page.height, absoluteTolerance = 20)
        assertColour(STAMP, page.getPixel(110, 110))
        assertColour(PAPER, page.getPixel(page.width - 110, page.height - 110))
    }

    @Test
    fun `keeps an upright whole photo without another JPEG pass`() {
        val photo = textPage().saveTo(folder.newFile())
        val jpeg = photo.readBytes()
        val destination = folder.newFile()

        engine.open(photo).use {
            // The capture flow moves an accepted photo before it crops it.
            photo.delete()
            it.crop(wholePage, destination)
        }

        assertContentEquals(jpeg, destination.readBytes())
    }

    @Test
    fun `turns a photo as its EXIF orientation says`() {
        val photo = drawing(PAGE_HEIGHT, PAGE_WIDTH, PAPER) {
            translate(0f, PAGE_WIDTH.toFloat())
            rotate(-90f)
            drawBitmap(textPage(), 0f, 0f, null)
        }.saveTo(folder.newFile())
        ExifInterface(photo).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, "${ExifInterface.ORIENTATION_ROTATE_90}")
            saveAttributes()
        }
        val destination = folder.newFile()

        val shown = engine.open(photo).use {
            it.crop(wholePage, destination)
            it.picture
        }

        // The page has no EXIF, because PDF viewers ignore it.
        for (picture in listOf(shown, read(destination))) {
            assertEquals(PAGE_WIDTH to PAGE_HEIGHT, picture.width to picture.height)
            assertColour(STAMP, picture.getPixel(110, 110))
        }
    }

    @Test
    fun `shows a smaller copy of a photo that Android refuses to draw`() {
        val photo = drawing(6000, 5000, PAPER) { fill(quad(0 to 0, 3000 to 0, 3000 to 5000, 0 to 5000), STAMP) }.saveTo(folder.newFile())

        val opened = engine.open(photo)

        assertEquals(6000 to 5000, opened.width to opened.height)
        assertEquals(3000 to 2500, opened.picture.width to opened.picture.height)
        assertColour(STAMP, opened.picture.getPixel(1400, 1250))
        assertColour(PAPER, opened.picture.getPixel(1600, 1250))
    }

    @Test
    fun `cleans the paper to white and keeps the stamp red`() {
        val page = cleaned(Filter(FilterKind.CLEAN))

        assertColour(WHITE, page.getPixel(PAGE_WIDTH / 2, 110))
        assertTrue(Color.red(page.getPixel(110, 110)) - Color.green(page.getPixel(110, 110)) > 100)
    }

    @Test
    fun `removes the colour for grayscale`() {
        val page = cleaned(Filter(FilterKind.GRAYSCALE))

        assertColour(WHITE, page.getPixel(PAGE_WIDTH / 2, 110))
        val stamp = page.getPixel(110, 110)
        assertTrue(abs(Color.red(stamp) - Color.green(stamp)) < 12, "#%06X".format(stamp))
    }

    private fun cleaned(filter: Filter): Bitmap {
        val destination = folder.newFile()
        engine.clean(textPage().saveTo(folder.newFile()), filter, destination)
        return read(destination)
    }

    @Test
    fun `turns a page clockwise`() {
        val page = engine.turn(textPage().jpeg(), clockwiseQuarterTurns = 1).picture()

        assertEquals(PAGE_HEIGHT to PAGE_WIDTH, page.width to page.height)
        assertColour(STAMP, page.getPixel(PAGE_HEIGHT - 110, 110))
    }

    @Test
    fun `shrinks a page`() {
        val page = engine.shrink(textPage().jpeg(), width = 620, height = 877).picture()

        assertEquals(620 to 877, page.width to page.height)
        assertColour(STAMP, page.getPixel(55, 55))
    }

    @Test
    fun `keeps the colours of a wide colour photo`() {
        val displayP3 = ColorSpace.get(ColorSpace.Named.DISPLAY_P3)
        val wide = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888, false, displayP3)
        Canvas(wide).drawColor(STAMP)

        val page = engine.turn(wide.jpeg(), clockwiseQuarterTurns = 1).picture()

        assertColour(STAMP, page.getPixel(32, 32), tolerance = 4)
    }

    @Test
    fun `refuses a damaged file`() {
        val jpeg = textPage().jpeg()

        for (size in listOf(200, jpeg.size / 2)) {
            val damaged = folder.newFile().apply { writeBytes(jpeg.copyOf(size)) }
            assertFailsWith<IOException> { engine.open(damaged) }
        }
    }

    @Test
    fun `a photo closes more than once and then refuses work`() {
        val photo = engine.open(textPage().saveTo(folder.newFile()))

        photo.close()
        photo.close()

        assertFailsWith<IllegalStateException> { photo.findPage() }
        assertFailsWith<IllegalStateException> { photo.crop(wholePage, folder.newFile()) }
    }

    // The app's core handles exceptions. An error would end the app.
    @Test
    fun `reports too little memory as an exception`() {
        assertFailsWith<IOException> { withinMemory { NativeEngine.newPixels(Int.MAX_VALUE, Int.MAX_VALUE) } }
    }

    private fun assertEquals(expected: Int, actual: Int, absoluteTolerance: Int) =
        assertTrue(abs(expected - actual) <= absoluteTolerance, "Expected about $expected but was $actual")

    private fun assertNear(expected: Quad, actual: Quad) = expected.corners.zip(actual.corners).forEach { (a, b) ->
        assertTrue(hypot(a.x - b.x, a.y - b.y) < CORNER_TOLERANCE, "Expected $expected but found $actual")
    }

    private companion object {
        /** Half a percent of the photo's diagonal. */
        const val CORNER_TOLERANCE = 10
    }
}
