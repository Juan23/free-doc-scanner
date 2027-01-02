package com.juan23.freedocscanner.capture

import android.app.Activity
import android.content.pm.ActivityInfo
import android.view.View
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.toSize
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.juan23.freedocscanner.RecordedHaptics
import com.juan23.freedocscanner.drawnPage
import com.juan23.freedocscanner.scan.CaptureActivity
import com.juan23.freedocscanner.scan.CaptureProblem
import com.juan23.freedocscanner.scan.CaptureState
import com.juan23.freedocscanner.scan.CapturedPage
import com.juan23.freedocscanner.scan.Photo
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Quad
import com.juan23.freedocscanner.scan.Review
import com.juan23.freedocscanner.theme.PhotoTheme
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h800dp-160dpi")
class CaptureScreensTest {
    @get:Rule val rule = createComposeRule()

    @get:Rule val folder = TemporaryFolder()

    private val events = mutableListOf<String>()

    private fun pages(count: Int) = List(count) { CapturedPage(it + 1, drawnPage(folder.newFile("shot$it.jpg")), cropFailed = false) }

    @Composable
    private fun Camera(state: CaptureState<*>, access: CameraAccess = CameraAccess.GRANTED, isReady: Boolean = true) {
        var isTorchOn by remember { mutableStateOf(false) }
        PhotoTheme {
            CameraScreen(
                state,
                access,
                isCameraReady = isReady,
                hasTorch = true,
                isTorchOn = isTorchOn,
                isSoundOn = false,
                onTakePhoto = { events += "photo" },
                onTorchChange = {
                    isTorchOn = it
                    events += "torch $it"
                },
                onSoundChange = { events += "sound $it" },
                onReviewPage = { events += "review $it" },
                onFinish = { events += "finish" },
                onClose = { events += "close" },
                onOpenSettings = { events += "settings" },
            ) {}
        }
    }

    @Test
    fun theShutterWaitsWhileAPageIsCropped() {
        rule.setContent { Camera(CaptureState<Photo>(isCropping = true)) }

        rule.onNodeWithContentDescription("Take photo").assertIsNotEnabled()
    }

    @Test
    fun aCameraThatOpensSlowlyShowsSoAndHasNoShutterUntilItsPictureMoves() {
        rule.mainClock.autoAdvance = false
        var isReady by mutableStateOf(false)
        rule.setContent { Camera(CaptureState<Photo>(), isReady = isReady) }

        rule.mainClock.advanceTimeBy(900)
        rule.onNodeWithContentDescription("Opening camera").assertDoesNotExist()
        rule.onNodeWithContentDescription("Take photo").assertIsNotEnabled()
        rule.mainClock.advanceTimeBy(200)
        rule.onNodeWithContentDescription("Opening camera").assertIsDisplayed()

        isReady = true
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithContentDescription("Opening camera").assertDoesNotExist()
        rule.onNodeWithContentDescription("Take photo").assertIsEnabled()
    }

    @Test
    fun aRefusedCameraDoesNotLookLikeOneThatOpens() {
        rule.mainClock.autoAdvance = false
        rule.setContent { Camera(CaptureState<Photo>(), CameraAccess.REFUSED, isReady = false) }

        rule.mainClock.advanceTimeBy(2_000)
        rule.onNodeWithContentDescription("Opening camera").assertDoesNotExist()
    }

    @Test
    fun theScreenTurnsOnlyAfterThePhotoIsTaken() {
        var state by mutableStateOf(CaptureState<Photo>())
        var activity: Activity? = null
        rule.setContent {
            activity = LocalActivity.current
            Camera(state)
        }

        state = CaptureState(activity = CaptureActivity.TakingPhoto)
        rule.waitForIdle()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, activity?.requestedOrientation)

        state = CaptureState(activity = CaptureActivity.FindingCorners)
        rule.waitForIdle()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, activity?.requestedOrientation)
    }

    @Test
    fun theShutterTakesAPhotoWithItsHaptic() {
        val haptics = RecordedHaptics()
        rule.setContent {
            CompositionLocalProvider(LocalHapticFeedback provides haptics) { Camera(CaptureState<Photo>()) }
        }

        rule.onNodeWithContentDescription("Take photo").performClick()

        assertEquals(listOf("photo"), events)
        assertEquals(listOf(HapticFeedbackType.ContextClick), haptics.given)
    }

    @Test
    fun theCameraStaysClosedWhileAPhotoThatWasInReviewOpensAndWhileTheScanIsSaved() {
        var state by mutableStateOf(CaptureState<Photo>(activity = CaptureActivity.ResumingReview))
        rule.setContent {
            PhotoTheme {
                CaptureScreen(
                    state,
                    reviewPicture = null,
                    CameraAccess.GRANTED,
                    isCameraReady = false,
                    hasTorch = false,
                    isTorchOn = false,
                    isSoundOn = false,
                    onTakePhoto = {},
                    onTorchChange = {},
                    onSoundChange = {},
                    onReviewPage = {},
                    onMoveCorner = { _, _ -> },
                    onRetake = {},
                    onNextPage = {},
                    onFinish = {},
                    onBack = {},
                    onClose = {},
                    onOpenSettings = {},
                    onDismissProblem = {},
                ) { Box(it.testTag("viewfinder")) }
            }
        }
        rule.onNodeWithTag("viewfinder").assertDoesNotExist()

        state = CaptureState(activity = CaptureActivity.PreparingPages, isFinishing = true)
        rule.onNodeWithTag("viewfinder").assertDoesNotExist()

        state = CaptureState(problem = CaptureProblem.PageNotOpened)
        rule.onNodeWithTag("viewfinder").assertExists()
    }

    @Test
    fun aRefusedCameraOffersSettingsAndNoShutter() {
        rule.setContent { Camera(CaptureState<Photo>(), CameraAccess.REFUSED) }

        rule.onNodeWithContentDescription("Take photo").assertIsNotEnabled()
        rule.onNodeWithText("Open Settings").performClick()

        assertEquals(listOf("settings"), events)
    }

    @Test
    fun theOnlyPageOpensForReviewAtOnce() {
        val state = CaptureState<Photo>(pages = pages(1))
        rule.setContent { Camera(state) }

        rule.onNodeWithContentDescription("Review 1 page").performClick()

        assertEquals(listOf("review 0"), events)
    }

    @Test
    fun theUserPicksWhichOfSeveralPagesToReview() {
        val state = CaptureState<Photo>(pages = pages(3))
        rule.setContent { Camera(state) }

        rule.onNodeWithContentDescription("Review 3 pages").performClick()
        rule.onNodeWithContentDescription("Page 2").performClick()

        assertEquals(listOf("review 1"), events)
    }

    @Test
    fun finishNeedsAPage() {
        rule.setContent { Camera(CaptureState<Photo>()) }

        rule.onNodeWithText("Finish").assertIsNotEnabled()
    }

    @Test
    fun finishSavesAgainAfterAFailedSave() {
        rule.setContent { Camera(CaptureState<Photo>(pages = pages(1), isSaving = true)) }

        rule.onNodeWithText("Finish").performClick()

        assertEquals(listOf("finish"), events)
    }

    @Test
    fun aFailedSaveSaysWhyNoPhotoCanBeTaken() {
        var state by mutableStateOf(CaptureState<Photo>(pages = pages(1)))
        rule.setContent { Camera(state) }
        val reason = rule.onNodeWithText("Saving has started", substring = true)
        reason.assertDoesNotExist()

        state = state.copy(isSaving = true)
        reason.assertIsDisplayed()
        rule.onNodeWithContentDescription("Take photo").assertIsNotEnabled()
    }

    @Test
    fun theTorchButtonSwitchesTheTorch() {
        rule.setContent { Camera(CaptureState<Photo>()) }

        rule.onNodeWithContentDescription("Torch").performClick()
        rule.onNodeWithContentDescription("Torch").performClick()

        assertEquals(listOf("torch true", "torch false"), events)
    }

    @Test
    fun progressShowsOnlyAfterOneSecondWithThePageCount() {
        rule.mainClock.autoAdvance = false
        rule.setContent { PhotoTheme { CaptureProgress(CaptureActivity.SavingPage(2, 5), hasProblem = false) } }

        rule.mainClock.advanceTimeBy(900)
        rule.onNodeWithText("Page 2 of 5").assertDoesNotExist()
        rule.mainClock.advanceTimeBy(200)
        rule.onNodeWithText("Page 2 of 5").assertExists()
    }

    @Test
    fun theCoverStaysUnderTheProblemThatEndsALongCapture() {
        var activity by mutableStateOf<CaptureActivity?>(CaptureActivity.TakingPhoto)
        var hasProblem by mutableStateOf(false)
        rule.mainClock.autoAdvance = false
        rule.setContent { PhotoTheme { CaptureProgress(activity, hasProblem, Modifier.testTag("cover")) } }
        rule.mainClock.advanceTimeBy(1_200)

        rule.runOnIdle {
            hasProblem = true
            activity = null
        }
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithTag("cover").assertExists()
        rule.onNodeWithText("Hold still").assertDoesNotExist()

        rule.mainClock.autoAdvance = true
        rule.runOnIdle { hasProblem = false }
        rule.onNodeWithTag("cover").assertDoesNotExist()
    }

    @Test
    fun theCoverStaysUnderTheProblemWhenThePhoneTurns() {
        var activity by mutableStateOf<CaptureActivity?>(CaptureActivity.TakingPhoto)
        val screen = StateRestorationTester(rule)
        rule.mainClock.autoAdvance = false
        screen.setContent { PhotoTheme { CaptureProgress(activity, hasProblem = activity == null, Modifier.testTag("cover")) } }
        rule.mainClock.advanceTimeBy(1_200)
        rule.runOnIdle { activity = null }
        rule.mainClock.autoAdvance = true

        screen.emulateSavedInstanceStateRestore()

        rule.onNodeWithTag("cover").assertExists()
    }

    @Test
    fun aProblemAfterAShortCaptureBringsNoCover() {
        var activity by mutableStateOf<CaptureActivity?>(CaptureActivity.TakingPhoto)
        rule.mainClock.autoAdvance = false
        rule.setContent { PhotoTheme { CaptureProgress(activity, hasProblem = activity == null, Modifier.testTag("cover")) } }
        rule.mainClock.advanceTimeBy(500)

        rule.runOnIdle { activity = null }
        rule.mainClock.advanceTimeBy(2_000)

        rule.onNodeWithTag("cover").assertDoesNotExist()
    }

    @Test
    fun aSaveProblemSaysWhichPagesFailedAndRetries() {
        val problem = CaptureProblem.PagesNotSaved(unsaved = listOf(2, 3), unfiltered = listOf(5))
        rule.setContent {
            PhotoTheme { CaptureProblemDialog(problem, isStorageFull = true, { events += "dismiss" }, { events += "retry" }, { events += "close" }) }
        }

        rule.onNodeWithText("Pages 2, 3 are not saved.\nPage 5 is saved without its filter.\nThe phone is full. Free some space, then try again.").assertExists()
        rule.onNodeWithText("Retry").performClick()

        assertEquals(listOf("retry"), events)
    }

    @Test
    fun aProblemGivesTheRejectHaptic() {
        val haptics = RecordedHaptics()
        rule.setContent {
            CompositionLocalProvider(LocalHapticFeedback provides haptics) {
                CaptureHaptics(CaptureState<Photo>(problem = CaptureProblem.PhotoNotTaken))
            }
        }
        rule.waitForIdle()

        assertEquals(listOf(HapticFeedbackType.Reject), haptics.given)
    }

    private class FakePhoto(override val width: Int, override val height: Int) : Photo {
        override fun findPage() = error("not used")

        override fun crop(corners: Quad, destination: File) = error("not used")

        override fun close() = Unit
    }

    private val corners = Quad(listOf(Point(100.0, 200.0), Point(900.0, 200.0), Point(900.0, 1800.0), Point(100.0, 1800.0)))

    @Composable
    private fun Review(isBusy: Boolean = false, photo: FakePhoto = FakePhoto(1000, 2000), picture: ImageBitmap = ImageBitmap(100, 200)) {
        PhotoTheme {
            CornerReviewScreen(
                Review(photo, corners, position = 4),
                picture,
                isBusy,
                onMoveCorner = { index, to -> events += "move $index to ${to.x.toInt()},${to.y.toInt()}" },
                onRetake = { events += "retake" },
                onNextPage = { events += "next" },
                onFinish = { events += "finish" },
                onBack = { events += "back" },
            )
        }
    }

    @Test
    fun aScreenReaderMovesACornerInSteps() {
        rule.setContent { Review() }

        val actions = rule.onNodeWithContentDescription("Bottom right corner").fetchSemanticsNode().config
            .getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertTrue(actions.single { it.label == "Move up" }.action())
        assertTrue(actions.single { it.label == "Move left" }.action())

        assertEquals(listOf("move 2 to 900,1760", "move 2 to 860,1800"), events)
    }

    @Test
    fun aDragFromACornerMovesThatCornerWithTheFinger() {
        rule.setContent { Review() }
        val photo = rule.onNodeWithContentDescription("Photo with the page outlined")
        val grab = handle("Top left corner") - photo.fetchSemanticsNode().positionInRoot
        val scale = photoScale()

        photo.performTouchInput { swipe(grab, grab + Offset(scale * 50, scale * 100)) }

        assertTrue(events.isNotEmpty(), "no corner moved")
        assertEquals("move 0 to 150,300", events.last())
    }

    private fun handle(name: String) = rule.onNodeWithContentDescription(name).fetchSemanticsNode().boundsInRoot.center

    private fun photoScale() = (handle("Top right corner").x - handle("Top left corner").x) / 800

    @Test
    @Config(qualifiers = "w411dp-h891dp-160dpi")
    fun thePhotoFillsTheWidthAndStaysOutOfTheBackGesture() {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            Review(photo = FakePhoto(1000, 1300))
        }
        val backGesture = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.systemGestures(), Insets.of(30, 0, 30, 0)).build()
        rule.runOnIdle { ViewCompat.dispatchApplyWindowInsets(view.rootView, backGesture) }

        val photoWidth = photoScale() * 1000
        val photoLeft = handle("Top left corner").x - photoScale() * 100
        assertTrue(photoWidth > 411 * 0.85f, "the photo is $photoWidth wide")
        assertTrue(photoLeft > 29.5f, "the photo starts at $photoLeft")
    }

    @Test
    @Config(qualifiers = "ar-ldrtl-w411dp-h891dp-160dpi")
    fun aCornerKeepsTheBackGestureAwayInARightToLeftLanguage() {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            Review(photo = FakePhoto(1600, 2000))
        }

        val photo = rule.onNodeWithContentDescription("Photo with the page outlined").fetchSemanticsNode()
        val frame = PhotoFrame(1600, 2000, Rect(24f, 24f, photo.size.width - 24f, photo.size.height - 24f))
        val drawn = corners.corners.map { (photo.positionInRoot + frame.onScreen(it)).round() }
        rule.runOnIdle {
            val kept = view.systemGestureExclusionRects
            assertTrue(drawn.all { corner -> kept.any { it.contains(corner.x, corner.y) } }, "corners at $drawn, kept $kept")
        }
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp-160dpi")
    fun aFingerAtTheScreenEdgeThatTakesACornerDoesNotGoBack() {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            Review(photo = FakePhoto(1600, 2000))
        }

        val leftCorners = listOf("Top left corner", "Bottom left corner").map { handle(it).round() }
        rule.runOnIdle {
            val kept = view.systemGestureExclusionRects
            leftCorners.forEach { corner -> assertTrue(kept.any { it.contains(1, corner.y) }, "corner at $corner, kept $kept") }
            val keptHeight = kept.filter { it.left <= 1 }.sumOf { it.height() }
            assertTrue(keptHeight <= 200, "Android ignores all over 200 dp, and this is $keptHeight")
        }
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land-160dpi")
    fun thePhotoFillsTheHeightOfATurnedPhone() {
        rule.setContent { Review() }

        val photoHeight = photoScale() * 2000
        assertTrue(photoHeight > 411 * 0.8f, "the photo is $photoHeight high")
        rule.onNodeWithText("Page 4").assertIsDisplayed()
        rule.onNodeWithContentDescription("Back to camera").performClick()
        rule.onNodeWithText("Finish").performClick()
        assertEquals(listOf("back", "finish"), events)
    }

    @Test
    fun theMagnifierShowsTheCornerInASmallerCopyOfThePhoto() {
        val copy = ImageBitmap(100, 200).apply { asAndroidBitmap().eraseColor(android.graphics.Color.RED) }
        rule.setContent { Review(picture = copy) }
        val photo = rule.onNodeWithContentDescription("Photo with the page outlined")
        val node = photo.fetchSemanticsNode()
        val corner = rule.onNodeWithContentDescription("Bottom right corner").fetchSemanticsNode().boundsInRoot.center - node.positionInRoot
        val magnifier = magnifierCentre(corner, node.size.toSize(), diameter = 108f, fingerGap = 28f, edgeInset = 4f)

        photo.performTouchInput { down(corner) }

        val besideTheCrosshair = magnifier - Offset(10f, 10f)
        assertEquals(1f, photo.captureToImage().toPixelMap()[besideTheCrosshair.x.toInt(), besideTheCrosshair.y.toInt()].red)
    }

    @Test
    fun aBusyReviewTakesNoAction() {
        rule.setContent { Review(isBusy = true) }

        rule.onNodeWithText("Finish").assertIsNotEnabled()
        rule.onNodeWithText("Retake").assertIsNotEnabled()
    }

    @Test
    fun reviewOffersRetakeNextPageAndFinish() {
        rule.setContent { Review() }

        rule.onNodeWithText("Retake").assertIsEnabled().performClick()
        rule.onNodeWithText("Next page").performClick()
        rule.onNodeWithText("Finish").performClick()

        assertEquals(listOf("retake", "next", "finish"), events)
    }
}
