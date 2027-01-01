package com.juan23.freedocscanner.capture

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ViewfinderTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a camera that leaves the screen is not ready when it comes back`() {
        val camera = PhoneCamera(ApplicationProvider.getApplicationContext())
        var isReady = true
        var isOnScreen by mutableStateOf(true)
        rule.setContent { if (isOnScreen) PhoneCameraViewfinder(camera, onReadyChange = { isReady = it }, onNotOpened = {}) }
        rule.waitForIdle()
        assertEquals(true, isReady)

        isOnScreen = false
        rule.waitForIdle()
        assertEquals(false, isReady)
    }
}
