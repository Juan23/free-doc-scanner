package com.juan23.freedocscanner.library

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.theme.AppTheme
import java.io.File
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-420dpi")
class ScanDetailScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val events = mutableListOf<String>()
    private val scan = Scan("1604432520000", "Taxes", listOf(missingPage("p4.jpg"), missingPage("p2.jpg"), missingPage("p7.jpg")))

    @BeforeTest fun prepare() = loadBufferClassesOnTestThread()

    private fun names(pages: List<File>) = pages.joinToString(" ") { it.name }

    private fun show(scan: Scan = this.scan, isBusy: Boolean = false) = rule.setContent {
        AppTheme {
            ScanDetailScreen(
                scan = scan,
                pageVersions = emptyMap(),
                isBusy = isBusy,
                onBack = { events += "back" },
                onOpenPage = { events += "open $it" },
                onAddPages = { events += "add" },
                onRename = { events += "rename $it" },
                onManagePages = { events += "manage" },
                onDeleteScan = { events += "delete" },
                onFilterPages = { events += "filter ${names(it)}" },
                onSaveJpeg = { events += "jpeg ${names(it)}" },
                onSavePdf = { events += "pdf ${names(it)}" },
            )
        }
    }

    @Test fun `a tap on a page opens that page`() {
        show()

        rule.onNodeWithContentDescription("Page 2").performClick()

        assertEquals(listOf("open 1"), events)
    }

    @Test fun `Save PDF takes every page when nothing is selected`() {
        show()

        rule.onNodeWithText("Save PDF").performClick()

        assertEquals(listOf("pdf p4.jpg p2.jpg p7.jpg"), events)
    }

    @Test fun `a long press selects, and Filter takes the selected pages in the order of the scan`() {
        show()

        rule.onNodeWithContentDescription("Page 3").performTouchInput { longClick() }
        rule.onNodeWithContentDescription("Page 1").performClick()
        rule.onNodeWithText("2 selected").assertIsDisplayed()
        rule.onNodeWithText("Filter").performClick()

        assertEquals(listOf("filter p4.jpg p7.jpg"), events)
    }

    @Test fun `a second tap takes a page out of the selection`() {
        show()

        rule.onNodeWithText("Select").performClick()
        rule.onNodeWithText("Select all").performClick()
        rule.onNodeWithContentDescription("Page 2").performClick()
        rule.onNodeWithText("Save JPEG").performClick()

        assertEquals(listOf("jpeg p4.jpg p7.jpg"), events)
    }

    @Test fun `Back leaves the selection and stays on the scan`() {
        show()
        rule.onNodeWithText("Select").performClick()

        // The selection must be on the screen before Back can leave it.
        rule.waitForIdle()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.onNodeWithContentDescription("Page 1").performClick()

        assertEquals(listOf("open 0"), events)
    }

    @Test fun `Rename saves the new name`() {
        show()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Rename").performClick()
        rule.onNode(hasSetTextAction()).performTextReplacement("Taxes 2020")
        rule.onNodeWithText("Save").performClick()

        assertEquals(listOf("rename Taxes 2020"), events)
    }

    @Test fun `Rename starts from the date's name when the scan has none, and Done saves`() {
        val dateName = Scan.defaultName(scan.id)
        show(scan.copy(name = dateName))

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Rename").performClick()
        rule.onNode(hasSetTextAction()).assertTextContains(dateName)
        rule.onNode(hasSetTextAction()).performImeAction()

        assertEquals(listOf("rename $dateName"), events)
    }

    @Test fun `Rename asks for the keyboard once its window has the focus`() {
        show()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Rename").performClick()

        val field = rule.onNode(hasSetTextAction()).assertIsNotFocused()
        rule.runOnIdle {
            val observer = checkNotNull(ShadowDialog.getLatestDialog().window).decorView.viewTreeObserver
            // Robolectric gives a dialog's window no focus by itself.
            ReflectionHelpers.callInstanceMethod<Unit>(observer, "dispatchOnWindowFocusChange", ClassParameter.from(Boolean::class.javaPrimitiveType, true))
        }
        field.assertIsFocused()
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land-420dpi")
    fun `Rename fits above the keyboard of a turned phone`() {
        show()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Rename").performClick()

        val field = rule.onNode(hasSetTextAction()).getBoundsInRoot()
        val save = rule.onNodeWithText("Save").getBoundsInRoot()
        assertTrue(save.bottom <= field.bottom, "Save at $save is below the field at $field")
    }

    @Test
    @Config(qualifiers = "w360dp-h400dp-420dpi")
    fun `the name has room in a small split-screen window`() {
        show()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Rename").performClick()

        val field = rule.onNode(hasSetTextAction()).getBoundsInRoot()
        assertTrue(field.width > 200.dp, "the field is at $field")
    }

    @Test fun `a scan is deleted only after a question`() {
        show()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Delete scan").performClick()
        rule.onNodeWithText("Delete this scan?").assertIsDisplayed()
        assertEquals(emptyList(), events)
        rule.onNodeWithText("Delete").performClick()

        assertEquals(listOf("delete"), events)
    }

    @Test fun `a tap on a page does nothing while the app is busy, and Back still works`() {
        show(isBusy = true)

        rule.onNodeWithContentDescription("Page 2").performClick()
        rule.onNodeWithContentDescription("Back").performClick()

        assertEquals(listOf("back"), events)
    }

    @Test fun `a long press selects nothing while the app is busy`() {
        show(isBusy = true)

        rule.onNodeWithContentDescription("Page 3").performTouchInput { longClick() }

        rule.onNodeWithText("1 selected").assertDoesNotExist()
    }

    @Test fun `Select starts no selection while the app is busy`() {
        show(isBusy = true)

        rule.onNodeWithText("Select").performClick()

        rule.onNodeWithText("0 selected").assertDoesNotExist()
    }

    @Test fun `More opens no menu while the app is busy`() {
        show(isBusy = true)

        rule.onNodeWithContentDescription("More").performClick()

        rule.onNodeWithText("Rename").assertDoesNotExist()
    }
}
