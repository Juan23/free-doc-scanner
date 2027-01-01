package com.juan23.freedocscanner

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The whole app on the engine and the phone's files. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MainActivityTest {
    @get:Rule val rule = createEmptyComposeRule()
    private val files: File = ApplicationProvider.getApplicationContext<Application>().filesDir

    @Test
    fun `saved scans from before the update show`() {
        val scan = File(files, "scans/1795000000000").apply { mkdirs() }
        scan.resolve("p1.jpg").writeBytes(byteArrayOf(0))
        scan.resolve("name.json").writeText("\"Rent\"")
        ActivityScenario.launch(MainActivity::class.java).use {
            rule.waitUntil(5_000) { rule.onAllNodesWithText("Rent").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Rent").assertIsDisplayed()
        }
    }
}
