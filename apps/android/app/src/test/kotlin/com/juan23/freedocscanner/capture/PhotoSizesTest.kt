package com.juan23.freedocscanner.capture

import android.util.Size
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PhotoSizesTest {
    private val fiftyMegapixels = Size(8160, 6120)
    private val twelveMegapixels = Size(4080, 3060)

    @Test
    fun `the largest photo that the screen can draw comes first`() =
        assertEquals(listOf(twelveMegapixels), drawableSizes(listOf(fiftyMegapixels, twelveMegapixels)))

    @Test
    fun `a camera with only larger photos still gets its smallest`() {
        val larger = Size(9000, 7000)
        assertEquals(listOf(fiftyMegapixels), drawableSizes(listOf(larger, fiftyMegapixels)))
    }
}
