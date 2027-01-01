package com.juan23.freedocscanner.engine

import android.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.IntSize
import com.juan23.freedocscanner.FilterPreview
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class EnginePreviewsTest {
    @get:Rule val hostEngine = HostEngine()

    @get:Rule val folder = TemporaryFolder()

    @Test
    fun `fits the page in the shown size and never enlarges it`() {
        assertEquals(620 to 877, preview(IntSize(620, 2000)).use { it.size() })
        assertEquals(PAGE_WIDTH to PAGE_HEIGHT, preview(IntSize(4000, 4000)).use { it.size() })
    }

    @Test
    fun `shows the page with each filter`() = preview(IntSize(620, 877)).use { preview ->
        fun paper(kind: FilterKind) = preview.draw(Filter(kind)).asAndroidBitmap().getPixel(310, 55)

        assertColour(WHITE, paper(FilterKind.CLEAN))
        assertColour(WHITE, paper(FilterKind.GRAYSCALE))
        assertColour(PAPER, paper(FilterKind.ORIGINAL))
    }

    @Test
    fun `a stronger filter draws darker ink`() {
        val page = drawing(600, 800, PAPER) {
            for (top in 100..600 step 50) fill(100, top, 500, top + 6, FADED_INK)
        }.saveTo(folder.newFile())

        EnginePreviews().open(page, IntSize(600, 800)).use { preview ->
            fun ink(strength: Double) =
                Color.green(preview.draw(Filter(FilterKind.CLEAN, strength)).asAndroidBitmap().getPixel(300, 303))

            assertTrue(ink(Filter.STRONG_STRENGTH) < ink(Filter.LIGHT_STRENGTH) - 10)
        }
    }

    @Test
    fun `closes more than once and then refuses work`() {
        val preview = preview(IntSize(620, 877))

        preview.close()
        preview.close()

        for (kind in FilterKind.entries) assertFailsWith<IllegalStateException> { preview.draw(Filter(kind)) }
    }

    private fun preview(shownSize: IntSize): FilterPreview =
        EnginePreviews().open(textPage().saveTo(folder.newFile()), shownSize)

    private fun FilterPreview.size() = draw(Filter(FilterKind.CLEAN)).let { it.width to it.height }
}
