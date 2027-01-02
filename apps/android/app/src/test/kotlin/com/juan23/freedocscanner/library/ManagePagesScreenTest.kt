package com.juan23.freedocscanner.library

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performCustomAccessibilityActionWithLabel
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import com.juan23.freedocscanner.RecordedHaptics
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.theme.AppTheme
import kotlin.math.abs
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-420dpi")
class ManagePagesScreenTest {
    @get:Rule val rule = createComposeRule()

    private val events = mutableListOf<String>()
    private lateinit var view: View
    private val threePages = Scan("1604432520000", "Taxes", listOf(missingPage("p4.jpg"), missingPage("p2.jpg"), missingPage("p7.jpg")))

    @BeforeTest fun prepare() = loadBufferClassesOnTestThread()

    private fun show(scan: Scan = threePages, haptics: HapticFeedback = RecordedHaptics()) = rule.setContent {
        view = LocalView.current
        CompositionLocalProvider(LocalHapticFeedback provides haptics) {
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
    }

    private fun top(handle: String) =
        rule.onNodeWithContentDescription(handle).fetchSemanticsNode().boundsInRoot.top

    private fun handles() =
        rule.onAllNodesWithContentDescription("Move page", substring = true).fetchSemanticsNodes()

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

    @Test fun `a page that is held at the edge moves on to the far end`() {
        show(Scan("1604432520000", "Taxes", List(40) { missingPage("p$it.jpg") }))
        val list = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val handle = rule.onNodeWithContentDescription("Move page 1").fetchSemanticsNode().boundsInRoot

        rule.mainClock.autoAdvance = false
        rule.onNodeWithContentDescription("Move page 1").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, (list.bottom - handle.center.y) / 10)) }
        }
        rule.mainClock.advanceTimeBy(20_000)
        rule.mainClock.autoAdvance = true
        rule.onRoot().performTouchInput { up() }

        assertEquals(listOf("move p0.jpg to 39"), events)
    }

    @Test fun `a page that is held above the list stays below the title bar`() {
        show(Scan("1604432520000", "Taxes", List(40) { missingPage("p$it.jpg") }))
        val firstRow = top("Move page 1")
        rule.onRoot().performTouchInput { repeat(3) { swipeUp() } }
        val carried = handles()[4]

        rule.mainClock.autoAdvance = false
        rule.onRoot().performTouchInput {
            down(carried.boundsInRoot.center)
            repeat(10) { moveBy(Offset(0f, -carried.boundsInRoot.center.y / 10)) }
        }
        // With a stopped clock, a look at the screen draws it, and gets the places from before.
        rule.mainClock.advanceTimeBy(100)
        handles()
        repeat(5) {
            rule.mainClock.advanceTimeBy(100)
            val tops = handles().map { it.boundsInRoot.top }
            assertTrue(tops.any { abs(it - firstRow) < 2 }, "No row at $firstRow in $tops")
        }
    }

    @Test fun `a page that is half under the title bar stays in its place after a small move`() {
        show(Scan("1604432520000", "Taxes", List(40) { missingPage("p$it.jpg") }))
        val rowHeight = top("Move page 2") - top("Move page 1")
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { scrollBy -> check(scrollBy(0f, rowHeight * 5.65f)) }
        rule.waitForIdle()
        val handle = rule.onNodeWithContentDescription("Move page 6").fetchSemanticsNode().boundsInRoot

        rule.mainClock.autoAdvance = false
        rule.onRoot().performTouchInput {
            down(handle.bottomCenter - Offset(0f, 12f))
            repeat(3) { moveBy(Offset(0f, 20f)) }
            up()
        }

        assertEquals(emptyList(), events)
    }

    @Test fun `the first page stays under the finger that carries it down`() {
        show(Scan("1604432520000", "Taxes", List(40) { missingPage("p$it.jpg") }))
        val twoRows = top("Move page 3") - top("Move page 1")
        val before = top("Move page 1")

        rule.onNodeWithContentDescription("Move page 1").performTouchInput { down(center) }
        repeat(20) {
            rule.onRoot().performTouchInput { moveBy(Offset(0f, twoRows / 20)) }
            rule.waitForIdle()
        }

        assertEquals(before + twoRows, top("Move page 3"), absoluteTolerance = 60f)
    }

    @Test fun `a page gives a haptic when it is picked up and at each new place`() {
        val haptics = RecordedHaptics()
        show(haptics = haptics)
        val oneRow = top("Move page 2") - top("Move page 1")
        val handle = rule.onNodeWithContentDescription("Move page 1")

        handle.performTouchInput {
            down(center)
            moveBy(Offset(0f, oneRow / 3))
        }
        assertEquals(HapticFeedbackConstants.DRAG_START, shadowOf(view).lastHapticFeedbackPerformed())
        handle.performTouchInput {
            repeat(20) { moveBy(Offset(0f, oneRow / 10)) }
            up()
        }

        assertEquals(listOf(HapticFeedbackType.SegmentTick, HapticFeedbackType.SegmentTick), haptics.given)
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
