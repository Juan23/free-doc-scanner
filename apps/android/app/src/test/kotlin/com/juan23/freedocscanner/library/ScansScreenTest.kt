package com.juan23.freedocscanner.library

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import com.juan23.freedocscanner.scan.Draft
import com.juan23.freedocscanner.scan.DraftPage
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.PendingPhoto
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.UnfinishedScan
import com.juan23.freedocscanner.theme.AppTheme
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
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

    private val many = LibraryState(
        scans = List(30) { Scan("${1604432599999 - it}", "Scan $it", listOf(missingPage("p1.jpg"))) },
        isLoading = false,
    )

    private fun show(state: LibraryState) = rule.setContent { Screen(state) }

    @Composable
    private fun Screen(state: LibraryState) {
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

    @Test
    @Config(qualifiers = "w891dp-h411dp-land-160dpi")
    fun `a turned phone shows the scans under an unfinished scan`() {
        show(many.copy(unfinished = ready))

        val firstScan = rule.onNodeWithText("Scan 0").getBoundsInRoot()
        assertTrue(firstScan.top < 411.dp / 2, "the first scan is at $firstScan")
    }

    @Test
    @Config(qualifiers = "w360dp-h340dp-land-160dpi", fontScale = 2f)
    fun `the unfinished card keeps its text readable in a small window with large text`() {
        show(LibraryState(isLoading = false, unfinished = ready))

        val text = rule.onNodeWithText("Unfinished scan").getBoundsInRoot()
        assertTrue(text.width > 150.dp, "the text is at $text")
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

    @Test fun `an unfinished scan shows above the scans when it comes in`() {
        var state by mutableStateOf(many)
        rule.setContent { Screen(state) }
        rule.waitForIdle()

        state = many.copy(unfinished = ready)

        rule.onNodeWithText("Unfinished scan").assertIsDisplayed()
        // A card under the app bar also counts as displayed.
        val scroll = rule.onNode(hasScrollToIndexAction()).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        assertEquals(0f, scroll.value())
    }

    @Test fun `an unfinished scan counts a new photo in corner review, and not a retake of its page`() {
        val shot = missingPage("shot.jpg")
        var draft by mutableStateOf(ready.draft.copy(pending = PendingPhoto(shot)))
        rule.setContent { Screen(LibraryState(isLoading = false, unfinished = UnfinishedScan.Ready(draft))) }
        rule.onNodeWithText("1 page").assertIsDisplayed()

        val page = DraftPage(shot, Quad(List(4) { Point(0.0, 0.0) }), shot)
        draft = ready.draft.copy(pages = listOf(page), pending = PendingPhoto(shot, replacing = 0))
        rule.onNodeWithText("1 page").assertIsDisplayed()
    }

    @Test fun `a new scan shows when it comes in above a scrolled list`() {
        var state by mutableStateOf(many)
        rule.setContent { Screen(state) }
        rule.onNode(hasScrollToIndexAction()).performScrollToIndex(20)

        state = many.copy(scans = listOf(Scan("1604432600000", "Newest", listOf(missingPage("p1.jpg")))) + many.scans)

        rule.onNodeWithText("Newest").assertIsDisplayed()
    }

    @Test fun `the list keeps its place while older scans load`() {
        var state by mutableStateOf(many.copy(scans = many.scans.take(25), isLoading = true))
        rule.setContent { Screen(state) }
        rule.onNode(hasScrollToIndexAction()).performScrollToIndex(20)
        rule.onNodeWithText("Scan 20").assertIsDisplayed()

        state = many

        rule.onNodeWithText("Scan 20").assertIsDisplayed()
    }

    @Test fun `the list keeps its place when the user comes back, and when a scan is gone`() {
        var state by mutableStateOf(many.copy(unfinished = ready))
        val restoration = StateRestorationTester(rule)
        restoration.setContent { Screen(state) }
        rule.onNode(hasScrollToIndexAction()).performScrollToIndex(21)
        rule.onNodeWithText("Scan 20").assertIsDisplayed()

        restoration.emulateSavedInstanceStateRestore()
        rule.onNodeWithText("Scan 20").assertIsDisplayed()

        state = state.copy(scans = many.scans.drop(1))
        rule.onNodeWithText("Scan 20").assertIsDisplayed()
    }
}
