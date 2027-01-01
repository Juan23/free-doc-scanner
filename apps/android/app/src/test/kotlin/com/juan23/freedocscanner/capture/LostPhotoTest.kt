package com.juan23.freedocscanner.capture

import com.juan23.freedocscanner.scan.PhotoLostToTurn
import java.io.File
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertFailsWith
import kotlin.test.assertSame
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest

class LostPhotoTest {
    private val closed = IOException("The camera is closed")

    private val camera = object : Camera {
        override val hasTorch = MutableStateFlow(false)
        override var isShutterSoundOn = false
        override suspend fun takePhoto(): File = throw closed
        override fun setTorch(on: Boolean) = Unit
    }

    @Test
    fun `a photo is lost to a turn only while the screen turns`() = runTest {
        assertFailsWith<PhotoLostToTurn> { camera.takePhoto(isTurning = { true }) }
        assertSame(closed, assertFailsWith<IOException> { camera.takePhoto(isTurning = { false }) })
    }
}
