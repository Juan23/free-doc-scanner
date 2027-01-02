package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.coroutines.CoroutineContext
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** The phone turned while it took the photo, which closed the camera. */
class PhotoLostToTurn(cause: Exception) : IOException(cause)

/**
 * Takes pages with the camera, from the first photo to the saved scan. The shutter is always the user's.
 * Call it on the thread of [scope]. Slow work runs in [worker].
 */
class CaptureFlow<P : Photo>(
    private val scope: CoroutineScope,
    private val worker: CoroutineContext,
    private val engine: ScanEngine<P>,
    private val drafts: DraftStore,
    scans: ScanStore,
    private var draft: Draft,
) {
    private class Reviewed<P>(val photo: P, val file: File)

    private val editor = PageEditor(engine)
    private val publisher = DraftPublisher(scans, editor)
    private val mutableState = MutableStateFlow(CaptureState<P>(isSaving = draft.isSaving))
    val state: StateFlow<CaptureState<P>> = mutableState.asStateFlow()

    private var reviewed: Reviewed<P>? = null
    private var retakenIndex: Int? = null

    /** The photo of the page that was accepted last, which saves a second decode. */
    private var decoded: Pair<DraftPage, P>? = null
    private val failedCrops = mutableMapOf<DraftPage, Exception>()
    private var cropping: Job? = null
    private var isCroppingPaused = false

    /** Takes a photo with the camera that is open now. */
    private val openCamera = MutableStateFlow<(suspend () -> File)?>(null)
    private val departures = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    init {
        showPages()
    }

    /** Continues a resumed scan where it stopped. */
    fun start() {
        val pending = draft.pending
        when {
            draft.isSaving -> finish()
            pending != null -> reviewPending(pending)
            else -> startCropping()
        }
    }

    private fun reviewPending(pending: PendingPhoto) = act(CaptureActivity.ResumingReview, CaptureProblem.PageNotOpened) {
        retakenIndex = pending.replacing
        mutableState.update { it.copy(retaking = pending.replacing?.let(draft::positionOf)) }
        try {
            openReview(pending.shot, pending.replacing ?: draft.pages.size) { photo -> photo.findPage() }
        } catch (error: Exception) {
            startCropping()
            throw error
        }
    }

    fun cameraOpened(camera: suspend () -> File) {
        openCamera.value = camera
    }

    fun cameraClosed() {
        openCamera.value = null
    }

    /** The app takes no photo by itself when the user comes back. */
    fun appLeft() {
        departures.tryEmit(Unit)
    }

    /**
     * [camera] returns the photo's file, which then belongs to this flow. After a [PhotoLostToTurn], the camera
     * that opens next takes the photo, one time.
     */
    fun takePhoto(camera: suspend () -> File) {
        if (!state.value.canTakePhoto) return
        act(CaptureActivity.TakingPhoto, CaptureProblem.PhotoNotTaken) {
            val taken = withTimeoutOrNull(CAMERA_ANSWER_LIMIT) { photoDespiteTurn(camera) }
                ?: return@act report(CaptureProblem.CameraNotAnswering)
            show(CaptureActivity.FindingCorners)
            val file = keepPending(taken)
            try {
                openReview(file, retakenIndex ?: draft.pages.size) { photo -> photo.findPage() }
            } catch (error: Exception) {
                deleteUnlessAccepted(file)
                throw error
            }
        }
    }

    /** Returns the photo's place in the unfinished scan, or its old place when it cannot be stored there. */
    private suspend fun keepPending(photo: File): File = withContext(NonCancellable) {
        try {
            draft = withContext(worker) { drafts.keepPending(draft, photo, retakenIndex) }
            checkNotNull(draft.pending).shot
        } catch (_: IOException) {
            // On a full phone the user can still review the photo. Accepting it stores it again and reports a failure.
            photo
        }
    }

    private suspend fun photoDespiteTurn(camera: suspend () -> File): File = try {
        camera()
    } catch (lost: PhotoLostToTurn) {
        // The closed camera can still be the open one here, because the photo is lost before its screen goes.
        val nextCamera = openCamera.filter { it != null && it !== camera }
        val next = merge(nextCamera, departures.map { null }).first() ?: throw lost
        next()
    }

    /** Opens corner review for an accepted page. */
    fun reviewPage(index: Int) {
        if (state.value.review != null || draft.isSaving) return
        act(CaptureActivity.OpeningPage, CaptureProblem.PageNotOpened) {
            pauseCropping()
            try {
                val page = draft.pages[index]
                openReview(page.shot, index) { page.corners }
                retakenIndex = index
            } catch (error: Exception) {
                startCropping()
                throw error
            }
        }
    }

    fun moveCorner(index: Int, to: Point) = mutableState.update { state ->
        val review = state.review
        if (review == null || state.isBusy) return@update state
        val corners = review.corners.withCorner(index, to, review.photo.width, review.photo.height)
        state.copy(review = review.copy(corners = corners))
    }

    /** Goes back to the camera for another photo of the same page. */
    fun retake() {
        if (state.value.isBusy || reviewed == null) return
        closeReview()
        mutableState.update { it.copy(retaking = retakenIndex?.let(draft::positionOf)) }
        startCropping()
    }

    /** Returns false when nothing is open over the camera, so that Back leaves it. */
    fun back(): Boolean {
        if (state.value.isBusy) return true
        if (reviewed == null && retakenIndex == null) return false
        retakenIndex = null
        retake()
        mutableState.update { it.copy(retaking = null) }
        return true
    }

    /** Keeps the reviewed page and returns to the camera. */
    fun nextPage() {
        if (reviewed == null) return
        act(CaptureActivity.PreparingPages, CaptureProblem.PageNotKept) { keepReviewedPage() }
    }

    /** Keeps the reviewed page, if there is one, and saves the scan. Call it again after a problem. */
    fun finish() {
        if (reviewed == null && draft.pages.isEmpty()) return
        act(CaptureActivity.PreparingPages, CaptureProblem.PageNotKept) {
            mutableState.update { it.copy(isFinishing = true) }
            keepReviewedPage()
            attempt(CaptureProblem.ScanNotSaved) { save() }
        }
    }

    /** Closes the camera. Accepted pages stay as the unfinished scan. */
    fun leave() {
        act(CaptureActivity.Closing, CaptureProblem.ScanNotSaved) {
            closeReview()
            pauseCropping()
            mutableState.update { it.copy(end = CaptureEnd.Left) }
        }
    }

    /** Frees the photo in memory. Call it when no screen shows this flow any more. A pending photo stays stored. */
    fun close() {
        val photo = freeReviewedPhoto() ?: return
        if (photo != draft.pending?.shot) deleteUnlessAccepted(photo)
    }

    fun cameraNotOpened() = report(CaptureProblem.CameraNotOpened)

    fun dismissProblem() = mutableState.update { it.copy(problem = null) }

    private suspend fun openReview(file: File, index: Int, corners: (P) -> Quad) {
        // A cancelled flow must still receive the photo, because only it can close it. The change of thread back
        // from the worker would drop the photo, unless it happens inside NonCancellable.
        withContext(NonCancellable) {
            val (photo, found) = withContext(worker) {
                val photo = engine.open(file)
                try {
                    photo to corners(photo)
                } catch (error: Exception) {
                    photo.close()
                    throw error
                }
            }
            reviewed = Reviewed(photo, file)
            mutableState.update { it.copy(review = Review(photo, found, draft.positionOf(index))) }
        }
        if (!scope.isActive) close()
    }

    private fun closeReview() {
        freeReviewedPhoto()?.let(::deleteUnlessAccepted)
    }

    private fun freeReviewedPhoto(): File? {
        val open = reviewed ?: return null
        reviewed = null
        mutableState.update { it.copy(review = null) }
        open.photo.close()
        return open.file
    }

    private fun deleteUnlessAccepted(photo: File) {
        if (draft.pages.any { it.shot == photo }) return
        photo.delete()
        if (photo == draft.pending?.shot) draft = draft.copy(pending = null)
    }

    private suspend fun keepReviewedPage() {
        val open = reviewed ?: return
        val corners = checkNotNull(state.value.review).corners
        val index = retakenIndex ?: draft.pages.size
        draft = withContext(worker) { drafts.accept(draft, open.file, corners, retakenIndex) }
        decoded = draft.pages[index] to open.photo
        reviewed = null
        retakenIndex = null
        deleteUnlessAccepted(open.file)
        failedCrops.keys.retainAll(draft.pages.toSet())
        mutableState.update { it.copy(review = null, retaking = null) }
        showPages()
        startCropping()
    }

    private suspend fun save() {
        failedCrops.clear()
        startCropping().join()
        showPages()
        val unprepared = positionsOf(failedCrops.keys)
        if (unprepared.isNotEmpty()) {
            return report(CaptureProblem.PagesNotPrepared(unprepared), failedCrops.values.any { it.isStorageFull })
        }
        if (!withContext(worker) { publisher.hasTarget(draft) }) return report(CaptureProblem.TargetDeleted)
        if (!draft.isSaving) draft = withContext(worker) { drafts.save(draft.copy(isSaving = true, pending = null)) }
        retakenIndex = null
        mutableState.update { it.copy(isSaving = true, retaking = null) }
        val result = withContext(worker) {
            publisher.publish(draft) { page -> show(CaptureActivity.SavingPage(page, draft.pages.size)) }
                .also { if (it is DraftPublisher.Result.Published) drafts.discard() }
        }
        when (result) {
            is DraftPublisher.Result.Published ->
                mutableState.update { it.copy(end = CaptureEnd.Saved(result.scan, draft.addsToScan)) }
            is DraftPublisher.Result.Failed -> report(
                CaptureProblem.PagesNotSaved(positionsOf(result.unsaved), positionsOf(result.unfiltered)),
                result.isStorageFull,
            )
        }
    }

    /** Crops one page at a time until none is left, or joins the run in progress. */
    private fun startCropping(): Job {
        isCroppingPaused = false
        cropping?.takeIf(Job::isActive)?.let { return it }
        mutableState.update { it.copy(isCropping = true) }
        return scope.launch {
            try {
                while (!isCroppingPaused) crop(nextToCrop() ?: break)
            } finally {
                decoded?.second?.close()
                decoded = null
                mutableState.update { it.copy(isCropping = false) }
            }
        }.also { cropping = it }
    }

    private suspend fun pauseCropping() {
        isCroppingPaused = true
        cropping?.join()
    }

    private suspend fun nextToCrop(): DraftPage? =
        decoded?.first ?: withContext(worker) { draft.pages.firstOrNull { it !in failedCrops && !it.output.exists() } }

    private suspend fun crop(page: DraftPage) {
        val inMemory = decoded?.takeIf { it.first == page }?.second
        decoded = null
        try {
            withContext(NonCancellable + worker) {
                (inMemory ?: engine.open(page.shot)).use { photo ->
                    val part = File("${page.output.path}.part")
                    photo.crop(page.corners, part)
                    part.syncToDisk()
                    part.publishAs(page.output)
                }
            }
        } catch (error: Exception) {
            failedCrops[page] = error
            showPages()
            return
        }
        if (isCroppingPaused) return
        try {
            withContext(worker) { editor.applyFilter(page.output, draft.filter) }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // Saving applies the filter to each page that lacks it, and reports a failure.
        }
    }

    private fun positionsOf(pages: Collection<DraftPage>) =
        draft.pages.withIndex().filter { it.value in pages }.map { draft.positionOf(it.index) }

    private fun showPages() = mutableState.update { state ->
        val pages = draft.pages.mapIndexed { index, page ->
            CapturedPage(draft.positionOf(index), page.shot, cropFailed = page in failedCrops)
        }
        state.copy(pages = pages)
    }

    private fun show(activity: CaptureActivity) = mutableState.update { it.copy(activity = activity) }

    private fun report(problem: CaptureProblem, isStorageFull: Boolean = false) =
        mutableState.update { it.copy(problem = problem, isStorageFull = isStorageFull, isFinishing = false) }

    /** Runs one action at a time. A press during another action does nothing. */
    private fun act(activity: CaptureActivity, problem: CaptureProblem, action: suspend () -> Unit) {
        if (state.value.isBusy) return
        mutableState.update { it.copy(activity = activity, problem = null) }
        scope.launch {
            try {
                attempt(problem, action)
            } finally {
                mutableState.update { it.copy(activity = null) }
            }
        }
    }

    private suspend fun attempt(problem: CaptureProblem, action: suspend () -> Unit) {
        try {
            action()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            report(problem, error.isStorageFull)
        }
    }
}

private val CAMERA_ANSWER_LIMIT = 10.seconds
