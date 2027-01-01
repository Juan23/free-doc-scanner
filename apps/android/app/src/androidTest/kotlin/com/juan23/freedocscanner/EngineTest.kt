package com.juan23.freedocscanner

import android.graphics.Bitmap
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class EngineTest {
    @Test
    fun shrinkAveragesEachBlockInItsPlace() {
        val orange = 0xFFF08010.toInt()
        val blue = 0xFF1030E0.toInt()
        val green = 0xFF20C040.toInt()
        val dark = 0xFF204060.toInt()
        val light = 0xFF406080.toInt()
        val photo = Bitmap.createBitmap(
            intArrayOf(
                orange, orange, blue, blue,
                orange, orange, blue, blue,
                green, green, dark, light,
                green, green, light, dark,
            ),
            4, 4, Bitmap.Config.ARGB_8888,
        )

        val small = Engine.shrink(photo, 2, 2)

        val pixels = IntArray(4).also { small.getPixels(it, 0, 2, 0, 0, 2, 2) }
        assertArrayEquals(intArrayOf(orange, blue, green, 0xFF305070.toInt()), pixels)
    }

    @Test
    fun aRefusedCallThrowsItsStatus() {
        val photo = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        val error = assertThrows(EngineException::class.java) { Engine.shrink(photo, 40_000, 2) }
        assertEquals(Engine.Status.TOO_LARGE, error.status)
    }

    @Test
    fun aClosedFilterThrowsAndClosesTwice() {
        val page = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        val clean = Engine.Clean(page)
        clean.close()
        clean.close()
        assertThrows(IllegalStateException::class.java) { clean.draw(page, 1.0, grayscale = false) }
    }
}
