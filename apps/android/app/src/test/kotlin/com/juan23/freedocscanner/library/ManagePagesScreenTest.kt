package com.juan23.freedocscanner.library

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performCustomAccessibilityActionWithLabel
import androidx.compose.ui.test.performTouchInput
import com.juan23.freedocscanner.scan.Scan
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
class ManagePagesScreenTest {
    @get:Rule val rule = createComposeRule()

    private val events = mutableListOf<String>()
    private val threePages = Scan("1604432520000", "Taxes", listOf(missingPage("p4.jpg"), missingPage("p2.jpg"), missingPage("p7.jpg")))

    @BeforeTest fun prepare() = loadBufferClassesOnTestThread()

    private fun show(scan: Scan = threePages) = rule.setContent {
        AppTheme {
            ManagePagesScreen(
                scan = scan,
                pageVersions = emptyMap(),
                isBusy = false,
                onBack = { events += "back" },
                onMovePage = { page, to -> events += "move ${page.name} to $to" },
                onDeletePage = { events += "delete ${it.name}" },
            )
        }
    }

    private fun top(handle: String) =
        rule.onNodeWithContentDescription(handle).fetchSemanticsNode().boundsInRoot.top

    @Test fun `a drag on the handle moves the page to the place where it is dropped`() {
        show()
        val twoRows = top("Move page 3") - top("Move page 1")

        rule.onNodeWithContentDescription("Move page 1").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, twoRows / 10)) }
            up()
        }

        assertEquals(listOf("move p4.jpg to 2"), events)
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun `TalkBack can move a page without a drag`() {
        show()

        rule.onNodeWithContentDescription("Move page 2").performCustomAccessibilityActionWithLabel("Move up")
        rule.onNodeWithContentDescription("Move page 2").performCustomAccessibilityActionWithLabel("Move down")

        assertEquals(listOf("move p2.jpg to 0", "move p2.jpg to 2"), events)
    }

    @Test fun `a page is deleted only after a question`() {
        show()

        rule.onNodeWithContentDescription("Delete page 2").performClick()
        rule.onNodeWithText("Delete page 2?").assertIsDisplayed()
        assertEquals(emptyList(), events)
        rule.onNodeWithText("Delete").performClick()

        assertEquals(listOf("delete p2.jpg"), events)
    }

    @Test fun `the question for the last page says that the scan goes too`() {
        show(Scan("1604432520000", "Taxes", listOf(missingPage("p4.jpg"))))

        rule.onNodeWithContentDescription("Delete page 1").performClick()

        rule.onNodeWithText("This also deletes the scan. Files that you saved stay.").assertIsDisplayed()
    }
}
