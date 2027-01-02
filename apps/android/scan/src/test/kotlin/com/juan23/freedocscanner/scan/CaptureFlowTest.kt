package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CaptureFlowTest {
    @get:Rule val phone = TemporaryFolder()

    private val engine = FakeEngine()
    private val drafts by lazy { DraftStore(phone.root) }
    private val scans by lazy { SavedScanStore(File(phone.root, "scans")) { 1 } }
    private val filter = Filter(FilterKind.CLEAN)
    private val newDraft = Draft.forNewScan("100", filter)

    private fun TestScope.flow(draft: Draft = newDraft) =
        CaptureFlow(this, StandardTestDispatcher(testScheduler), engine, drafts, scans, draft).also {
            it.start()
            advanceUntilIdle()
        }

    private fun camera(content: String): suspend () -> File = { photo(content) }

    private fun photo(content: String) = File(phone.root, "camera-$content.jpg").apply { writeText(content) }

    private fun TestScope.shoot(flow: CaptureFlow<*>, vararg photos: String) {
        for (content in photos) {
            flow.takePhoto(camera(content))
            advanceUntilIdle()
            flow.nextPage()
            advanceUntilIdle()
        }
    }

    private fun savedPages(id: String = "100") = scans.read(id)?.scan?.pages.orEmpty().map(File::readText)

    private fun existingScan(): Scan {
        val folder = scans.folder("50").apply { mkdirs() }
        File(folder, "p3.jpg").writeText("existing")
        return Scan("50", "Scan", listOf(File(folder, "p3.jpg")))
    }

    @Test
    fun `photos become a saved scan in the order that they were taken`() = runTest {
        val flow = flow()
        shoot(flow, "first")
        flow.takePhoto(camera("second"))
        advanceUntilIdle()
        flow.finish()
        advanceUntilIdle()

        val end = assertIs<CaptureEnd.Saved>(flow.state.value.end)
        assertEquals(listOf("clean@1.0 crop first", "clean@1.0 crop second"), end.scan.pages.map(File::readText))
        assertEquals(listOf("crop first", "crop second"), end.scan.pages.map { PageFiles.originalOf(it)?.readText() })
        assertNull(drafts.read())
        assertEquals(emptyList(), engine.openPhotos)
        assertEquals(emptyList(), phone.root.list().orEmpty().filter { it.startsWith("camera") })
    }

    @Test
    fun `corner review opens with the page found and crops from the photo in memory`() = runTest {
        val flow = flow()
        flow.takePhoto(camera("page"))
        advanceUntilIdle()
        assertEquals(PAGE, flow.state.value.review?.corners)
        assertEquals(1, flow.state.value.review?.position)

        flow.moveCorner(0, Point(2.0, 3.0))
        flow.nextPage()
        advanceUntilIdle()
        assertEquals(Point(2.0, 3.0), drafts.read()?.pages?.single()?.corners?.corners?.first())
        assertEquals(listOf("open page"), engine.steps.filter { it.startsWith("open") })
    }

    @Test
    fun `the camera waits for the crop, and a second press of the shutter does nothing`() = runTest {
        val flow = flow()
        val shutter = CompletableDeferred<File>()
        flow.takePhoto { shutter.await() }
        testScheduler.runCurrent()
        assertFalse(flow.state.value.canTakePhoto)
        flow.takePhoto(camera("second"))
        shutter.complete(photo("first"))
        advanceUntilIdle()
        assertEquals("first", flow.state.value.review?.photo?.content)

        val readyDuringCrop = mutableListOf<Boolean>()
        engine.beforeStep = { step -> if (step == "crop first") readyDuringCrop += flow.state.value.canTakePhoto }
        flow.nextPage()
        advanceUntilIdle()
        assertEquals(listOf(false), readyDuringCrop)
        assertTrue(flow.state.value.canTakePhoto)
    }

    @Test
    fun `a camera that does not answer is reported, and its late photo is not added`() = runTest {
        val flow = flow()
        val stuck = CompletableDeferred<File>()
        flow.takePhoto { stuck.await() }
        advanceTimeBy(11_000)
        assertEquals(CaptureProblem.CameraNotAnswering, flow.state.value.problem)
        assertEquals(true, flow.state.value.problem?.needsNewCamera)
        assertTrue(flow.state.value.canTakePhoto)

        flow.takePhoto(camera("second"))
        stuck.complete(photo("late"))
        advanceUntilIdle()
        assertEquals("second", flow.state.value.review?.photo?.content)
        flow.finish()
        advanceUntilIdle()
        assertEquals(1, savedPages().size)
    }

    @Test
    fun `a photo lost to a turn is taken again by the camera that opens after it, one time`() = runTest {
        val flow = flow()
        val closed = suspend { throw PhotoLostToTurn(IOException()) }
        flow.cameraOpened(closed)
        flow.takePhoto(closed)
        runCurrent()
        assertEquals(CaptureActivity.TakingPhoto, flow.state.value.activity)

        flow.cameraClosed()
        flow.cameraOpened(camera("after the turn"))
        advanceUntilIdle()
        assertEquals("after the turn", flow.state.value.review?.photo?.content)
        flow.finish()
        advanceUntilIdle()
        assertEquals(listOf("clean@1.0 crop after the turn"), savedPages())
    }

    @Test
    fun `a photo lost to a turn is not taken again after the user left the app`() = runTest {
        val flow = flow()
        flow.takePhoto { throw PhotoLostToTurn(IOException()) }
        runCurrent()
        flow.appLeft()
        runCurrent()
        flow.cameraOpened(camera("by itself"))
        advanceUntilIdle()

        assertNull(flow.state.value.review)
        assertFalse(File(phone.root, "camera-by itself.jpg").exists())
        assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        assertTrue(flow.state.value.canTakePhoto)
    }

    @Test
    fun `a photo lost to two turns is reported`() = runTest {
        val flow = flow()
        flow.takePhoto { throw PhotoLostToTurn(IOException()) }
        flow.cameraOpened { throw PhotoLostToTurn(IOException()) }
        advanceTimeBy(1_000)

        assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        assertTrue(flow.state.value.canTakePhoto)
    }

    @Test
    fun `a full phone is the cause when a page is not prepared and when a photo is not read`() = runTest {
        val flow = flow()
        flow.takePhoto(camera("page"))
        advanceUntilIdle()
        engine.beforeStep = { throw IOException("write failed: ENOSPC (No space left on device)") }
        flow.finish()
        advanceUntilIdle()
        assertIs<CaptureProblem.PagesNotPrepared>(flow.state.value.problem)
        assertTrue(flow.state.value.isStorageFull)

        flow.takePhoto(camera("next"))
        advanceUntilIdle()
        assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        assertTrue(flow.state.value.isStorageFull)
        engine.beforeStep = { throw IOException("Broken") }
        flow.takePhoto(camera("last"))
        advanceUntilIdle()
        assertFalse(flow.state.value.isStorageFull)
    }

    @Test
    fun `a photo that cannot be read is reported and removed`() = runTest {
        engine.broken += "dark"
        val flow = flow()
        flow.takePhoto(camera("dark"))
        advanceUntilIdle()

        assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        assertFalse(File(phone.root, "camera-dark.jpg").exists())
        flow.dismissProblem()
        assertTrue(flow.state.value.canTakePhoto)
    }

    @Test
    fun `Retake drops the photo and keeps nothing of it`() = runTest {
        val flow = flow()
        flow.takePhoto(camera("blurred"))
        advanceUntilIdle()
        flow.retake()
        advanceUntilIdle()

        assertNull(flow.state.value.review)
        assertEquals(emptyList(), engine.openPhotos)
        assertFalse(File(phone.root, "camera-blurred.jpg").exists())
        assertNull(drafts.read())
    }

    @Test
    fun `an accepted page can be taken again in its place`() = runTest {
        val flow = flow()
        shoot(flow, "first", "blurred", "last")
        flow.reviewPage(1)
        advanceUntilIdle()
        assertEquals(2, flow.state.value.review?.position)
        flow.retake()
        advanceUntilIdle()
        assertEquals(2, flow.state.value.retaking)
        shoot(flow, "sharp")
        assertNull(flow.state.value.retaking)
        flow.finish()
        advanceUntilIdle()

        assertEquals(listOf("first", "sharp", "last").map { "clean@1.0 crop $it" }, savedPages())
    }

    @Test
    fun `back closes corner review first, then a retake, and then it is free to leave`() = runTest {
        val flow = flow()
        shoot(flow, "first")
        flow.reviewPage(0)
        advanceUntilIdle()
        flow.retake()
        advanceUntilIdle()
        flow.takePhoto(camera("second"))
        advanceUntilIdle()

        assertTrue(flow.back())
        assertNull(flow.state.value.review)
        assertNull(flow.state.value.retaking)
        assertFalse(flow.back())
        assertEquals(listOf("first"), flow.state.value.pages.map { it.shot.readText() })
    }

    @Test
    fun `leaving keeps the accepted pages as the unfinished scan`() = runTest {
        val flow = flow()
        shoot(flow, "first")
        flow.takePhoto(camera("unaccepted"))
        advanceUntilIdle()
        flow.leave()
        advanceUntilIdle()
        assertEquals(CaptureEnd.Left, flow.state.value.end)
        assertEquals(emptyList(), engine.openPhotos)

        val resumed = flow(assertNotNull(drafts.read()))
        shoot(resumed, "second")
        resumed.finish()
        advanceUntilIdle()
        assertEquals(listOf("clean@1.0 crop first", "clean@1.0 crop second"), savedPages())
    }

    /** The system stops the app: the flow ends without a word from the user. */
    private fun TestScope.stopDuringReview(draft: Draft, photo: String, before: (CaptureFlow<*>) -> Unit = {}) {
        val app = CoroutineScope(StandardTestDispatcher(testScheduler) + Job())
        val flow = CaptureFlow(app, StandardTestDispatcher(testScheduler), engine, drafts, scans, draft)
        flow.start()
        advanceUntilIdle()
        before(flow)
        flow.takePhoto(camera(photo))
        advanceUntilIdle()
        app.cancel()
        flow.close()
    }

    @Test
    fun `a first photo in corner review when the system stops the app is reviewed again and not accepted by itself`() = runTest {
        stopDuringReview(newDraft, "page")

        val whileOpening = mutableListOf<CaptureActivity?>()
        lateinit var resumed: CaptureFlow<*>
        engine.beforeStep = { step -> if (step == "open page") whileOpening += resumed.state.value.activity }
        resumed = CaptureFlow(
            this, StandardTestDispatcher(testScheduler), engine, drafts, scans, assertNotNull(DraftStore(phone.root).read()),
        )
        resumed.start()
        advanceUntilIdle()
        assertEquals(listOf<CaptureActivity?>(CaptureActivity.ResumingReview), whileOpening)
        assertEquals("page", resumed.state.value.review?.photo?.content)
        assertEquals(emptyList(), resumed.state.value.pages)
        resumed.finish()
        advanceUntilIdle()
        assertEquals(listOf("clean@1.0 crop page"), savedPages())
        assertNull(drafts.read())
    }

    @Test
    fun `a retake in corner review when the system stops the app still replaces its page in the scan that it is for`() = runTest {
        val target = Draft.addingTo(existingScan(), nextPageNumber = 4, filter)
        stopDuringReview(target, "sharp") { flow ->
            shoot(flow, "blurred", "last")
            flow.reviewPage(0)
            advanceUntilIdle()
            flow.retake()
            advanceUntilIdle()
        }

        val resumed = flow(assertNotNull(drafts.read()))
        assertEquals("sharp", resumed.state.value.review?.photo?.content)
        assertEquals(2, resumed.state.value.review?.position)
        assertEquals(listOf("blurred", "last"), resumed.state.value.pages.map { it.shot.readText() })
        resumed.finish()
        advanceUntilIdle()
        assertEquals(listOf("existing", "clean@1.0 crop sharp", "clean@1.0 crop last"), savedPages("50"))
    }

    @Test
    fun `the camera stays closed from Finish to the saved scan, and opens again after a problem`() = runTest {
        val flow = flow()
        flow.takePhoto(camera("page"))
        advanceUntilIdle()
        val whileCropping = mutableListOf<Boolean>()
        engine.beforeStep = { step ->
            if (step == "crop page") {
                whileCropping += flow.state.value.isCameraClosed
                if (whileCropping.size == 1) throw IOException("first try")
            }
        }
        flow.finish()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PagesNotPrepared(listOf(1)), flow.state.value.problem)
        assertFalse(flow.state.value.isCameraClosed)

        flow.finish()
        advanceUntilIdle()
        assertEquals(listOf(true, true), whileCropping)
        assertIs<CaptureEnd.Saved>(flow.state.value.end)
        assertTrue(flow.state.value.isCameraClosed)
    }

    @Test
    fun `a page whose crop fails is named, and Finish tries only that page again`() = runTest {
        val flow = flow()
        shoot(flow, "good")
        flow.takePhoto(camera("bad"))
        advanceUntilIdle()
        engine.broken += "bad"
        flow.finish()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PagesNotPrepared(listOf(2)), flow.state.value.problem)
        assertEquals(listOf(false, true), flow.state.value.pages.map(CapturedPage::cropFailed))
        assertEquals(emptyList(), savedPages())

        engine.broken -= "bad"
        engine.steps.clear()
        flow.dismissProblem()
        flow.finish()
        advanceUntilIdle()
        assertEquals(listOf("clean@1.0 crop good", "clean@1.0 crop bad"), savedPages())
        assertFalse("crop good" in engine.steps)
    }

    @Test
    fun `added pages keep their numbers when saving fails and runs again`() = runTest {
        val scan = existingScan()
        val flow = flow(Draft.addingTo(scan, nextPageNumber = 4, filter))
        shoot(flow, "second", "third")
        // A folder in the way of the page file stops its publication.
        val blocked = File(scans.folder("50"), "p4.jpg").block()
        flow.finish()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PagesNotSaved(unsaved = listOf(2), unfiltered = emptyList()), flow.state.value.problem)
        assertFalse(flow.state.value.canTakePhoto)
        flow.reviewPage(0)
        advanceUntilIdle()
        assertNull(flow.state.value.review)

        blocked.deleteRecursively()
        val resumed = flow(assertNotNull(drafts.read()))
        advanceUntilIdle()
        assertIs<CaptureEnd.Saved>(resumed.state.value.end)
        assertEquals(listOf("existing", "clean@1.0 crop second", "clean@1.0 crop third"), savedPages("50"))
        assertEquals("crop second", File(scans.folder("50"), "o4.jpg").readText())
    }

    @Test
    fun `a page no longer waits for its retake once saving has started`() = runTest {
        val flow = flow()
        shoot(flow, "first")
        flow.reviewPage(0)
        advanceUntilIdle()
        flow.retake()
        advanceUntilIdle()
        File(scans.folder("100"), "p1.jpg").block()

        flow.finish()
        advanceUntilIdle()
        assertTrue(flow.state.value.isSaving)
        assertNull(flow.state.value.retaking)
        assertFalse(flow.back())
    }

    @Test
    fun `a page whose filter fails is saved without it, and saving again filters only that page`() = runTest {
        val flow = flow(Draft.addingTo(existingScan(), nextPageNumber = 4, filter))
        engine.broken += "crop second"
        shoot(flow, "second", "third")
        flow.finish()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PagesNotSaved(unsaved = emptyList(), unfiltered = listOf(2)), flow.state.value.problem)
        assertEquals(listOf("existing", "crop second", "clean@1.0 crop third"), savedPages("50"))

        engine.broken -= "crop second"
        engine.steps.clear()
        flow.finish()
        advanceUntilIdle()
        assertIs<CaptureEnd.Saved>(flow.state.value.end)
        assertEquals(listOf("existing", "clean@1.0 crop second", "clean@1.0 crop third"), savedPages("50"))
        assertEquals(listOf("clean@1.0 crop second"), engine.steps)
    }

    @Test
    fun `a save that cannot be recorded keeps the accepted pages`() = runTest {
        val flow = flow()
        shoot(flow, "first")
        val blocked = File(phone.root, "capture-draft/3.json").block()
        flow.finish()
        advanceUntilIdle()
        assertEquals(CaptureProblem.ScanNotSaved, flow.state.value.problem)
        assertFalse(flow.state.value.isSaving)
        assertEquals(emptyList(), savedPages())

        blocked.deleteRecursively()
        val resumed = flow(assertNotNull(drafts.read()))
        resumed.finish()
        advanceUntilIdle()
        assertEquals(listOf("clean@1.0 crop first"), savedPages())
    }

    @Test
    fun `a failed save counts only the accepted pages when the photo in corner review cannot be read`() = runTest {
        val accepted = drafts.accept(newDraft, photo("first"), PAGE)
        engine.broken += "unreadable"
        val flow = flow(drafts.keepPending(accepted, photo("unreadable")))
        assertEquals(CaptureProblem.PageNotOpened, flow.state.value.problem)

        File(scans.folder("100"), "p1.jpg").block()
        flow.finish()
        advanceUntilIdle()

        assertEquals(CaptureProblem.PagesNotSaved(unsaved = listOf(1), unfiltered = emptyList()), flow.state.value.problem)
        assertEquals(1, drafts.read()?.photoCount)
    }

    private fun uncroppedDraft() =
        listOf("first", "second").fold(newDraft) { draft, content -> drafts.accept(draft, photo(content), PAGE) }

    @Test
    fun `Finish during the crops of a resumed scan crops each page once`() = runTest {
        val flow = CaptureFlow(this, StandardTestDispatcher(testScheduler), engine, drafts, scans, uncroppedDraft())
        flow.start()
        flow.finish()
        advanceUntilIdle()

        assertEquals(listOf("crop first", "crop second"), engine.steps.filter { it.startsWith("crop") })
        assertEquals(listOf("clean@1.0 crop first", "clean@1.0 crop second"), savedPages())
    }

    @Test
    fun `crops wait while corner review is open and continue after it`() = runTest {
        val flow = CaptureFlow(this, StandardTestDispatcher(testScheduler), engine, drafts, scans, uncroppedDraft())
        engine.beforeStep = { step -> if (step == "crop first") flow.reviewPage(0) }
        flow.start()
        advanceUntilIdle()
        assertEquals(listOf("first"), engine.openPhotos.map { it.content })
        assertFalse("crop second" in engine.steps)

        engine.beforeStep = {}
        flow.retake()
        advanceUntilIdle()
        assertTrue("crop second" in engine.steps)
    }

    @Test
    fun `pages are never added to a deleted scan`() = runTest {
        val scan = existingScan()
        val flow = flow(Draft.addingTo(scan, nextPageNumber = 4, filter))
        shoot(flow, "second")
        scans.delete("50")
        flow.finish()
        advanceUntilIdle()

        assertEquals(CaptureProblem.TargetDeleted, flow.state.value.problem)
        assertFalse(scans.folder("50").exists())
    }

    @Test
    fun `an original left by a discarded save does not become the new page's original`() = runTest {
        val scan = existingScan()
        File(scans.folder("50"), "o4.jpg").writeText("discarded")
        val flow = flow(Draft.addingTo(scan, nextPageNumber = 4, filter))
        shoot(flow, "new")
        flow.finish()
        advanceUntilIdle()

        assertEquals("crop new", File(scans.folder("50"), "o4.jpg").readText())
    }

    @Test
    fun `a photo that cannot be stored stays in corner review`() = runTest {
        val flow = flow()
        flow.takePhoto(camera("page"))
        advanceUntilIdle()
        val blocked = File(phone.root, "capture-draft/2.json").block()
        flow.nextPage()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PageNotKept, flow.state.value.problem)
        assertEquals("page", flow.state.value.review?.photo?.content)

        blocked.deleteRecursively()
        flow.nextPage()
        advanceUntilIdle()
        assertEquals(listOf("page"), flow.state.value.pages.map { it.shot.readText() })
    }

    @Test
    fun `a photo that could not be stored is stored with the next try`() = runTest {
        val flow = flow()
        val inTheWay = File(phone.root, "capture-draft").apply { writeText("no folder") }
        flow.takePhoto(camera("page"))
        advanceUntilIdle()
        flow.nextPage()
        advanceUntilIdle()
        assertEquals(CaptureProblem.PageNotKept, flow.state.value.problem)

        inTheWay.delete()
        flow.nextPage()
        advanceUntilIdle()

        assertEquals(listOf("page"), flow.state.value.pages.map { it.shot.readText() })
    }

    @Test
    fun `a camera that fails leaves the flow ready for the next photo`() = runTest {
        val flow = flow()
        flow.takePhoto { throw IOException("No camera") }
        advanceUntilIdle()
        assertEquals(CaptureProblem.PhotoNotTaken, flow.state.value.problem)
        assertTrue(flow.state.value.canTakePhoto)
    }

    @Test
    fun `a camera that does not open is reported until the user tries again`() = runTest {
        val flow = flow()
        flow.cameraNotOpened()
        assertEquals(CaptureProblem.CameraNotOpened, flow.state.value.problem)
        flow.dismissProblem()
        assertNull(flow.state.value.problem)
    }

    @Test
    fun `a photo is freed when the app closes the camera while it opens or is reviewed`() = runTest {
        val screen = CoroutineScope(StandardTestDispatcher(testScheduler) + Job())
        val flow = CaptureFlow(screen, StandardTestDispatcher(testScheduler), engine, drafts, scans, newDraft)
        flow.takePhoto(camera("first"))
        advanceUntilIdle()
        assertEquals(1, engine.openPhotos.size)
        flow.close()
        assertEquals(emptyList(), engine.openPhotos)

        engine.beforeStep = { step -> if (step.startsWith("open")) screen.cancel() }
        flow.takePhoto(camera("second"))
        advanceUntilIdle()
        assertEquals(emptyList(), engine.openPhotos)
    }
}
