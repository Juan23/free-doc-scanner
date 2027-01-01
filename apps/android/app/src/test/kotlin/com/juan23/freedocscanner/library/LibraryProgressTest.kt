package com.juan23.freedocscanner.library

import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.juan23.freedocscanner.scan.LibraryActivity
import com.juan23.freedocscanner.scan.Notice
import com.juan23.freedocscanner.theme.AppTheme
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LibraryProgressTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `progress shows the page count after one second`() {
        rule.mainClock.autoAdvance = false
        rule.setContent { AppTheme { LibraryProgress(LibraryActivity.WritingPdf(page = 2, total = 5)) } }

        rule.mainClock.advanceTimeBy(900)
        rule.onNodeWithText("Page 2 of 5").assertDoesNotExist()
        rule.mainClock.advanceTimeBy(200)

        rule.onNodeWithText("Page 2 of 5").assertIsDisplayed()
    }

    @Test fun `a notice shows in the snackbar and is then marked as shown`() {
        var notice by mutableStateOf<Notice?>(Notice.JpegsSaved(3))
        var shown = 0
        rule.mainClock.autoAdvance = false
        rule.setContent {
            AppTheme {
                val hostState = remember { SnackbarHostState() }
                NoticeSnackbar(notice, hostState) { shown++; notice = null }
                Scaffold(snackbarHost = { SnackbarHost(hostState) }) {}
            }
        }

        rule.mainClock.advanceTimeBy(1_000)
        rule.onNodeWithText("3 JPEGs saved to the gallery").assertIsDisplayed()
        assertEquals(0, shown)
        rule.mainClock.advanceTimeBy(20_000)

        assertEquals(1, shown)
    }
}
