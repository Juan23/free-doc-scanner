package com.juan23.freedocscanner.library

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.juan23.freedocscanner.scan.Draft
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.UnfinishedScan
import com.juan23.freedocscanner.theme.AppTheme
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-420dpi")
class ScansScreenTest {
    @get:Rule val rule = createComposeRule()

    private val events = mutableListOf<String>()
    private val taxes = Scan("1604432520000", "Taxes", listOf(missingPage("p1.jpg")))
    private val letter = Scan("1604432530000", "Letter", listOf(missingPage("p1.jpg"), missingPage("p2.jpg")))
    private val ready = UnfinishedScan.Ready(Draft.forNewScan("1", Filter(FilterKind.CLEAN)))

    @BeforeTest fun prepare() = loadBufferClassesOnTestThread()

    private fun show(state: LibraryState) = rule.setContent {
        AppTheme {
            ScansScreen(
                state = state,
                onStartScan = { events += "scan" },
                onOpenScan = { events += "open ${it.name}" },
                onResume = { events += "resume" },
                onDiscard = { events += "discard" },
                onReload = { events += "reload" },
            )
        }
    }

    @Test fun `a tap on a scan opens that scan`() {
        show(LibraryState(scans = listOf(letter, taxes), isLoading = false))

        rule.onNodeWithText("Taxes").performClick()

        assertEquals(listOf("open Taxes"), events)
    }

    @Test fun `the Scan button starts a scan`() {
        show(LibraryState(isLoading = false))

        rule.onNodeWithContentDescription("Scan").performClick()

        assertEquals(listOf("scan"), events)
    }

    @Test fun `an unfinished scan can be resumed`() {
        show(LibraryState(isLoading = false, unfinished = ready))

        rule.onNodeWithText("Resume").performClick()

        assertEquals(listOf("resume"), events)
    }

    @Test fun `an unfinished scan is discarded only after a question`() {
        show(LibraryState(isLoading = false, unfinished = UnfinishedScan.TargetDeleted))

        rule.onNodeWithText("Discard").performClick()
        rule.onNodeWithText("Discard the unfinished scan?").assertIsDisplayed()
        assertEquals(emptyList(), events)
        rule.onNode(hasText("Discard") and hasAnyAncestor(isDialog())).performClick()

        assertEquals(listOf("discard"), events)
    }

    @Test fun `an unfinished scan that cannot be read can be read again`() {
        show(LibraryState(isLoading = false, unfinished = UnfinishedScan.Unreadable))

        rule.onNodeWithText("Retry").performClick()

        assertEquals(listOf("reload"), events)
    }

    @Test fun `hidden pages can be loaded again`() {
        show(LibraryState(scans = listOf(taxes), isLoading = false, hasHiddenPages = true))

        rule.onNodeWithText("Retry").performClick()

        assertEquals(listOf("reload"), events)
    }
}
