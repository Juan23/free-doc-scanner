package com.juan23.freedocscanner

import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.pm.ActivityInfo
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import com.juan23.freedocscanner.engine.HostEngine
import com.juan23.freedocscanner.engine.PAGE_WIDTH
import com.juan23.freedocscanner.engine.PAPER
import com.juan23.freedocscanner.engine.WHITE
import com.juan23.freedocscanner.engine.assertColour
import com.juan23.freedocscanner.engine.read
import com.juan23.freedocscanner.engine.saveTo
import com.juan23.freedocscanner.engine.textPage
import com.juan23.freedocscanner.library.loadBufferClassesOnTestThread
import com.juan23.freedocscanner.scan.CaptureActivity
import com.juan23.freedocscanner.scan.CaptureProblem
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.PageFiles
import com.juan23.freedocscanner.scan.PhotoLostToTurn
import java.io.File
import java.io.IOException
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The whole app on the engine and the phone's files. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MainActivityTest {
    @get:Rule val hostEngine = HostEngine()

    @get:Rule val rule = createEmptyComposeRule()
    private val files: File = ApplicationProvider.getApplicationContext<Application>().filesDir

    @Before fun prepare() {
        loadBufferClassesOnTestThread()
    }

    @Test
    fun `the app never opens twice, because two copies overwrite the same draft`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val activity = context.packageManager.getActivityInfo(ComponentName(context, MainActivity::class.java), 0)

        assertEquals(ActivityInfo.LAUNCH_SINGLE_TASK, activity.launchMode)
    }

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

    @Test
    fun `a scan opens in the page editor, gets a filter and is deleted`() {
        val scan = File(files, "scans/1795000000000").apply { mkdirs() }
        scan.resolve("name.json").writeText("\"Rent\"")
        val page = textPage().saveTo(scan.resolve("p1.jpg"))
        val before = page.readBytes()
        // Robolectric's decoder fails when its first use is on a background thread.
        assertColour(PAPER, read(page).getPixel(PAGE_WIDTH / 2, 110))
        ActivityScenario.launch(MainActivity::class.java).use {
            tapWhenShown(hasText("Rent"))
            tapWhenShown(hasContentDescription("Page 1"))
            tapWhenShown(hasText("Grayscale"))
            rule.waitUntil(20_000) { PageFiles.filterOf(page)?.kind == FilterKind.GRAYSCALE }
            assertContentEquals(before, PageFiles.originalOf(page)?.readBytes())
            assertColour(WHITE, read(page).getPixel(PAGE_WIDTH / 2, 110))

            tapWhenShown(hasContentDescription("Close"))
            tapWhenShown(hasContentDescription("More"))
            tapWhenShown(hasText("Delete scan"))
            tapWhenShown(hasText("Delete"))
            rule.waitUntil(5_000) { rule.onAllNodesWithText("Scans stay on this phone.").fetchSemanticsNodes().isNotEmpty() }
            assertFalse(scan.exists())
        }
    }

    @Test
    fun `a photo lost to a turn waits for the next camera, and not after the user leaves the app`() {
        ActivityScenario.launch(MainActivity::class.java).use { app ->
            lateinit var model: AppModel
            app.onActivity { model = ViewModelProvider(it)[AppModel::class.java] }
            waitFor { !model.library.state.value.isLoading }
            app.onActivity { model.library.startCapture() }
            waitFor { model.capture.value?.state?.value?.canTakePhoto == true }
            val flow = checkNotNull(model.capture.value)
            app.onActivity { flow.takePhoto { throw PhotoLostToTurn(IOException()) } }

            app.recreate()
            rule.waitForIdle()
            assertEquals(CaptureActivity.TakingPhoto, flow.state.value.activity)

            app.moveToState(Lifecycle.State.CREATED)
            rule.waitForIdle()
            assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        }
    }

    @Test
    fun `Scans never shows between the camera and the saved scan`() {
        val photo = textPage().saveTo(File(files, "photo.jpg"))
        // Robolectric's decoder fails when its first use is on a background thread.
        assertColour(PAPER, read(photo).getPixel(PAGE_WIDTH / 2, 110))
        ActivityScenario.launch(MainActivity::class.java).use { app ->
            lateinit var model: AppModel
            app.onActivity { model = ViewModelProvider(it)[AppModel::class.java] }
            waitFor { !model.library.state.value.isLoading }
            app.onActivity { model.library.startCapture() }
            waitFor { model.capture.value?.state?.value?.canTakePhoto == true }
            val flow = checkNotNull(model.capture.value)
            app.onActivity { flow.takePhoto { photo } }
            waitFor(20_000) { flow.state.value.review != null }

            rule.mainClock.autoAdvance = false
            app.onActivity { flow.finish() }
            waitFor(20_000) {
                rule.mainClock.advanceTimeByFrame()
                assertEquals(0, rule.onAllNodesWithText("Scans").fetchSemanticsNodes().size)
                model.capture.value == null
            }
            rule.mainClock.advanceTimeByFrame()
            assertEquals(0, rule.onAllNodesWithText("Scans").fetchSemanticsNodes().size)
        }
    }

    private fun waitFor(timeoutMillis: Long = 5_000, condition: () -> Boolean) = rule.waitUntil(timeoutMillis) {
        // Runs the main thread's work, which a condition without a look at the screen does not.
        rule.waitForIdle()
        condition()
    }

    private fun tapWhenShown(matcher: SemanticsMatcher) {
        rule.waitUntil(10_000) { rule.onAllNodes(matcher and hasClickAction() and isEnabled()).fetchSemanticsNodes().size == 1 }
        rule.onNode(matcher and hasClickAction()).performClick()
    }
}
