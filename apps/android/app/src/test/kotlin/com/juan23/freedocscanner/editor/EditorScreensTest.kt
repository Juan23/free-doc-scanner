package com.juan23.freedocscanner.editor

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.IntSize
import androidx.core.graphics.Insets
import androidx.core.graphics.get
import androidx.core.graphics.luminance
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.drawToBitmap
import com.juan23.freedocscanner.RecordedHaptics
import com.juan23.freedocscanner.drawnPage
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.theme.AppTheme
import com.juan23.freedocscanner.theme.PhotoTheme
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h800dp-160dpi")
class EditorScreensTest {
    @get:Rule val rule = createComposeRule()

    @get:Rule val folder = TemporaryFolder()

    private val events = mutableListOf<String>()
    private val haptics = RecordedHaptics()

    private fun name(filter: Filter?) = filter?.let { "${it.kind.name.lowercase()} ${it.strength}" }

    private fun pages(count: Int, filter: Filter? = Filter(FilterKind.CLEAN, 1.7), hasOriginal: Boolean = true) = List(count) {
        val original = if (hasOriginal) drawnPage(folder.newFile("o$it.jpg")) else null
        EditedPage(drawnPage(folder.newFile("p$it.jpg")), version = 0, original, filter)
    }

    @Composable
    private fun Editor(pages: List<EditedPage>, page: Int = 0, isNewScan: Boolean = false, isBusy: Boolean = false) {
        CompositionLocalProvider(LocalHapticFeedback provides haptics) {
            PhotoTheme {
                PageEditorScreen(
                    pages,
                    page,
                    thumbnails = null,
                    preview = null,
                    isBusy = isBusy,
                    isNewScan = isNewScan,
                    onPageChange = { events += "page $it" },
                    onPageSpaceChange = {},
                    onPageLoaded = { _, _ -> },
                    onPreview = { events += "preview ${name(it)}" },
                    onFilter = { events += "filter ${name(it)}" },
                    onApplyToAll = { events += "all ${name(it)}" },
                    onRotate = { events += "rotate" },
                    onUseForNewScans = { events += "default ${name(it)}" },
                    onSaveJpeg = { events += "jpeg" },
                    onSavePdf = { events += "pdf" },
                    onClose = { events += "close" },
                )
            }
        }
    }

    @Test
    fun anotherFilterStartsAtNormalStrengthWithATick() {
        rule.setContent { Editor(pages(1)) }

        rule.onNodeWithText("Clean").assertIsSelected()
        rule.onNodeWithText("Grayscale").performClick()

        assertEquals(listOf("filter grayscale 1.0"), events)
        assertEquals(listOf(HapticFeedbackType.SegmentTick), haptics.given)
    }

    @Test
    fun theSliderChangesThePageWhileTheFingerMovesAndAppliesOnRelease() {
        rule.setContent { Editor(pages(1, Filter(FilterKind.CLEAN, 2.0))) }
        rule.onNodeWithContentDescription("Strength").performClick()

        rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
            .performTouchInput {
                down(Offset(width * 0.9f, centerY))
                repeat(5) { moveBy(Offset(-width * 0.06f, 0f)) }
                moveTo(Offset(width * 0.44f, centerY))
                up()
            }

        val previews = events.filter { it.startsWith("preview") }
        assertTrue(previews.size > 1, "no preview while the finger moved: $events")
        assertEquals("preview clean 1.0", previews.last())
        assertEquals("filter clean 1.0", events.last())
        assertEquals(1, events.count { it.startsWith("filter") })
        assertEquals(listOf(HapticFeedbackType.SegmentTick), haptics.given)
    }

    @Test
    fun strengthIsOffForAPageWithoutAFilterStrength() {
        rule.setContent { Editor(pages(1, Filter(FilterKind.ORIGINAL))) }

        rule.onNodeWithContentDescription("Strength").assertIsNotEnabled()
    }

    @Test
    fun beforeNeedsAnUntouchedPhoto() {
        rule.setContent { Editor(pages(1, hasOriginal = false)) }

        rule.onNodeWithText("Before").assertIsNotEnabled()
        rule.onNodeWithText("After").assertIsEnabled()
    }

    @Test
    fun aHeldPageShowsItsUntouchedPhotoUntilTheFingerLifts() {
        val original = drawnPage(folder.newFile("o.jpg"), paper = android.graphics.Color.BLUE)
        rule.setContent { Editor(listOf(EditedPage(drawnPage(folder.newFile("p.jpg")), version = 0, original, filter = null))) }
        rule.waitUntil(5_000) { rule.onAllNodesWithContentDescription("Page 1").fetchSemanticsNodes().isNotEmpty() }
        val page = rule.onNodeWithContentDescription("Page 1")
        fun waitForPaper(isBlue: Boolean) = rule.waitUntil(5_000) {
            val picture = page.captureToImage().toPixelMap()
            (0 until picture.height).any { y -> picture[picture.width / 2, y].let { it.blue > 0.9f && it.red < 0.1f } } == isBlue
        }
        waitForPaper(isBlue = false)

        page.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        waitForPaper(isBlue = true)
        assertTrue(HapticFeedbackType.LongPress in haptics.given)

        page.performTouchInput { up() }
        waitForPaper(isBlue = false)
    }

    @Test
    fun applyToAllGivesThisPagesFilterAndNeedsMorePages() {
        rule.setContent { Editor(pages(3), page = 1) }

        rule.onNodeWithContentDescription("Apply to all 3 pages").performClick()

        assertEquals(listOf("all clean 1.7"), events)
    }

    @Test
    fun onePageHasNoApplyToAll() {
        rule.setContent { Editor(pages(1)) }

        rule.onNodeWithContentDescription("Apply to 1 page").assertDoesNotExist()
        rule.onNodeWithContentDescription("Rotate").performClick()
        assertEquals(listOf("rotate"), events)
    }

    @Test
    fun moreOffersThisPagesFilterForNewScans() {
        rule.setContent { Editor(pages(1)) }

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Use for new scans").performClick()

        assertEquals(listOf("default clean 1.7"), events)
    }

    @Test
    fun aNewOnePageScanSavesFromTheEditor() {
        rule.setContent { Editor(pages(1), isNewScan = true) }

        rule.onNodeWithText("Save JPEG").performClick()
        rule.onNodeWithText("Save PDF").performClick()

        assertEquals(listOf("jpeg", "pdf"), events)
    }

    @Test
    fun aSwipeGoesToTheNextPage() {
        rule.setContent { Editor(pages(3)) }

        rule.waitUntil(5_000) { rule.onAllNodesWithContentDescription("Page 1").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithContentDescription("Page 1").performTouchInput { swipeLeft() }
        rule.waitForIdle()

        assertEquals(listOf("page 1"), events)
    }

    @Test
    fun aBusyEditorChangesNothing() {
        rule.setContent { Editor(pages(2), isBusy = true) }

        rule.onNodeWithContentDescription("Rotate").assertIsNotEnabled()
        rule.onNodeWithText("Grayscale").assertIsNotEnabled()
        rule.onNodeWithContentDescription("Apply to all 2 pages").assertIsNotEnabled()
    }

    @Composable
    private fun Sheet(page: EditedPage, snackbar: SnackbarHostState = SnackbarHostState(), onPageSpaceChange: (IntSize) -> Unit = {}) = AppTheme {
        FilterPagesSheet(
            page,
            pageCount = 3,
            thumbnails = null,
            preview = null,
            isBusy = false,
            onPageSpaceChange = onPageSpaceChange,
            onPageLoaded = { _, _ -> },
            onPreview = { events += "preview ${name(it)}" },
            onFilter = { events += "filter ${name(it)}" },
            onUseForNewScans = { events += "default ${name(it)}" },
            onDismiss = { events += "dismiss" },
            snackbarHostState = snackbar,
        )
    }

    @Composable
    private fun SheetWithMessage() {
        val snackbar = remember { SnackbarHostState() }
        LaunchedEffect(snackbar) { snackbar.showSnackbar("3 pages changed") }
        Sheet(pages(1).single(), snackbar)
    }

    @Test
    fun theFilterSheetShowsItsMessage() {
        rule.setContent { SheetWithMessage() }

        rule.onNodeWithText("3 pages changed").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-160dpi")
    fun theFilterSheetShowsItsMessageOnATurnedPhone() {
        rule.setContent { SheetWithMessage() }

        rule.onNodeWithText("3 pages changed").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-160dpi")
    fun theFilterSheetLeavesRoomForThePageOnATurnedPhone() {
        val page = pages(1).single()
        var space = IntSize.Zero
        rule.setContent { Sheet(page) { space = it } }
        rule.waitForIdle()

        assertTrue(space.height > 250 && space.width > 300, "the page has $space")
        rule.onNodeWithText("Original").performClick()
        rule.onNodeWithContentDescription("Close").performClick()
        assertEquals(listOf("filter original 1.0", "dismiss"), events)
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-notnight-160dpi")
    fun theLightSideSheetStaysBelowTheWhiteStatusIcons() {
        rule.setContent { Sheet(pages(1).single()) }
        val window = rule.runOnIdle { checkNotNull(ShadowDialog.getLatestDialog().window).decorView }
        val statusBar = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 24, 0, 0)).build()
        rule.runOnIdle { ViewCompat.dispatchApplyWindowInsets(window, statusBar) }

        val picture = rule.runOnIdle { window.drawToBitmap() }
        assertTrue(picture[780, 12].luminance < 0.2f, "the sheet is behind the status icons")
        assertTrue(picture[780, 36].luminance > 0.8f, "no sheet under the status bar")
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-notnight-160dpi")
    fun theLightSideSheetStaysBesideTheWhiteNavigationButtons() {
        rule.setContent { Sheet(pages(1).single()) }
        val window = rule.runOnIdle { checkNotNull(ShadowDialog.getLatestDialog().window).decorView }
        val buttons = WindowInsetsCompat.Builder()
            .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 48, 0))
            .setInsets(WindowInsetsCompat.Type.tappableElement(), Insets.of(0, 0, 48, 0))
            .build()
        rule.runOnIdle { ViewCompat.dispatchApplyWindowInsets(window, buttons) }

        val picture = rule.runOnIdle { window.drawToBitmap() }
        assertTrue(picture[776, 180].luminance < 0.2f, "the sheet is behind the navigation buttons")
        assertTrue(picture[744, 340].luminance > 0.8f, "no sheet beside the navigation buttons")
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-160dpi")
    fun navigationButtonsBesideThePageTakeNoRoomFromItTwice() {
        var space = IntSize.Zero
        rule.setContent { Sheet(pages(1).single()) { space = it } }
        val window = rule.runOnIdle { checkNotNull(ShadowDialog.getLatestDialog().window).decorView }
        val widthBefore = rule.runOnIdle { space.width }
        val buttons = WindowInsetsCompat.Builder()
            .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(48, 0, 0, 0))
            .setInsets(WindowInsetsCompat.Type.tappableElement(), Insets.of(48, 0, 0, 0))
            .build()
        rule.runOnIdle { ViewCompat.dispatchApplyWindowInsets(window, buttons) }

        assertEquals(widthBefore - 48, rule.runOnIdle { space.width })
    }

    @Test
    fun theSheetFiltersWithTheLivePagesFilterShown() {
        val page = pages(1).single()
        rule.setContent { Sheet(page) }

        rule.onNodeWithText("Filter 3 pages").assertExists()
        rule.onNodeWithText("Clean").assertIsSelected()
        rule.onNodeWithText("Original").performClick()
        rule.onNodeWithText("Use for new scans").performClick()

        assertEquals(listOf("filter original 1.0", "default clean 1.7"), events)
    }
}
