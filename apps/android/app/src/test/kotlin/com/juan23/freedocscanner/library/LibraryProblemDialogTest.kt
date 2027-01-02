package com.juan23.freedocscanner.library

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.juan23.freedocscanner.scan.Draft
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.LibraryProblem
import com.juan23.freedocscanner.scan.OldPdf
import com.juan23.freedocscanner.scan.UnfinishedScan
import com.juan23.freedocscanner.theme.AppTheme
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LibraryProblemDialogTest {
    @get:Rule val rule = createComposeRule()

    private val events = mutableListOf<String>()
    private val ready = UnfinishedScan.Ready(Draft.forNewScan("1", Filter(FilterKind.CLEAN)))

    private fun show(problem: LibraryProblem, unfinished: UnfinishedScan? = null, canRetry: Boolean = false, isStorageFull: Boolean = false) =
        rule.setContent {
            AppTheme {
                LibraryProblemDialog(
                    problem = problem,
                    unfinished = unfinished,
                    isStorageFull = isStorageFull,
                    onRetry = if (canRetry) ({ events += "retry" }) else null,
                    onResume = { events += "resume" },
                    onDiscard = { events += "discard" },
                    onDismiss = { events += "dismiss" },
                )
            }
        }

    @Test fun `Retry closes the problem and runs the action again`() {
        show(LibraryProblem.PdfNotSaved(), canRetry = true)

        rule.onNodeWithText("Retry").performClick()

        assertEquals(listOf("dismiss", "retry"), events)
    }

    @Test fun `a failed filter names the pages`() {
        show(LibraryProblem.PagesNotFiltered(listOf(2, 5)))

        rule.onNodeWithText("Could not change pages 2, 5").assertIsDisplayed()
    }

    @Test fun `a JPEG save that stopped says how many pages are saved and how many are not`() {
        show(LibraryProblem.JpegsNotSaved(saved = 2, remaining = listOf(File("p3.jpg"), File("p4.jpg"), File("p5.jpg"))))

        rule.onNodeWithText("Could not save 3 JPEGs").assertIsDisplayed()
        rule.onNodeWithText("2 pages are in the gallery.").assertIsDisplayed()
    }

    @Test fun `a full phone is named beside what it stopped`() {
        show(LibraryProblem.JpegsNotSaved(saved = 1, remaining = listOf(File("p2.jpg"))), isStorageFull = true)

        rule.onNodeWithText("1 page is in the gallery.\nThe phone is full. Free some space, then try again.").assertIsDisplayed()
    }

    @Test fun `a lost PDF is named`() {
        show(LibraryProblem.PdfNotSaved(OldPdf.LOST))

        rule.onNodeWithText("The PDF that was there before is lost.").assertIsDisplayed()
    }

    @Test fun `a PDF that is perhaps damaged is not called lost`() {
        show(LibraryProblem.PdfNotSaved(OldPdf.UNCERTAIN))

        rule.onNodeWithText("The PDF that was there before may be damaged. Open it to check.").assertIsDisplayed()
    }

    @Test fun `an unfinished scan in the way can be resumed`() {
        show(LibraryProblem.UnfinishedScanFirst, ready)

        rule.onNodeWithText("Resume").performClick()

        assertEquals(listOf("dismiss", "resume"), events)
    }

    @Test fun `an unfinished scan in the way is discarded only after a question`() {
        show(LibraryProblem.UnfinishedScanFirst, ready)

        rule.onNodeWithText("Discard").performClick()
        rule.onNodeWithText("Discard the unfinished scan?").assertIsDisplayed()
        assertEquals(emptyList(), events)
        rule.onNodeWithText("Discard").performClick()

        assertEquals(listOf("dismiss", "discard"), events)
    }
}
