package com.juan23.freedocscanner.capture

import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@OptIn(ExperimentalCoroutinesApi::class)
class CameraOpeningTest {
    @Test
    fun `a camera that another app keeps is reported`() = runTest {
        assertFailsWith<IOException> { MutableStateFlow(false).failWhenClosedTooLong() }
    }

    @Test
    fun `a camera that opens in time works until another app takes it`() = runTest {
        val isOpen = MutableStateFlow(false)
        val watch = backgroundScope.launch { assertFailsWith<IOException> { isOpen.failWhenClosedTooLong() } }
        advanceTimeBy(4_000)
        isOpen.value = true
        advanceTimeBy(60_000)
        assertTrue(watch.isActive)

        isOpen.value = false
        advanceTimeBy(6_000)
        assertTrue(watch.isCompleted)
    }
}
