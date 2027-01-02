package com.juan23.freedocscanner.editor

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.IntSize
import com.juan23.freedocscanner.FilterPreview
import com.juan23.freedocscanner.FilterPreviews
import com.juan23.freedocscanner.scan.Filter
import java.io.File
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The page that a preview is for. [original] is its untouched photo, and [shownSize] the space on screen. */
data class PreviewSubject(val page: File, val original: File, val shownSize: IntSize)

/** [page] says which page the picture is of, so that a screen never draws it over another page. */
class PreviewPicture(val page: File, val image: ImageBitmap)

/**
 * Shows one page with a filter while the user chooses it. Call it on the thread of [scope]. Drawing runs in [worker].
 */
class LivePreview(
    private val scope: CoroutineScope,
    private val worker: CoroutineContext,
    private val previews: FilterPreviews,
) {
    private class Request(val subject: PreviewSubject, val filter: Filter)

    private class OpenPage(val subject: PreviewSubject, val preview: FilterPreview)

    private val mutablePicture = MutableStateFlow<PreviewPicture?>(null)
    val picture: StateFlow<PreviewPicture?> = mutablePicture.asStateFlow()

    /** The request whose picture belongs on the screen. */
    private var wanted: Request? = null
    private var drawn: Request? = null
    private var open: OpenPage? = null
    private var damaged: PreviewSubject? = null
    private var drawing: Job? = null
    private var isClosing = false
    private var keptVersion: Int? = null

    fun show(subject: PreviewSubject, filter: Filter) {
        if (picture.value?.page != subject.page) mutablePicture.value = null
        keptVersion = null
        isClosing = false
        if (subject == damaged) return
        wanted = Request(subject, filter)
        if (drawing?.isActive != true) drawing = scope.launch { drawWanted() }
    }

    /** Takes the picture off the screen. The page stays open for the next [show]. */
    fun hide() {
        wanted = null
        keptVersion = null
        mutablePicture.value = null
    }

    /** Keeps the picture until [pageLoaded] reports a version of the page after [version]. */
    fun keepUntilLoaded(version: Int) {
        keptVersion = version
    }

    fun pageLoaded(page: File, version: Int) {
        val kept = keptVersion ?: return
        if (page == wanted?.subject?.page && version > kept) hide()
    }

    /** Takes the picture off the screen and frees the open page. Call it when the screen closes. */
    fun close() {
        hide()
        if (drawing?.isActive == true) isClosing = true else closePage()
    }

    private suspend fun drawWanted() {
        try {
            while (true) {
                val request = wanted?.takeIf { it !== drawn } ?: break
                val image = draw(request)
                drawn = request
                if (image != null && wanted === request) mutablePicture.value = PreviewPicture(request.subject.page, image)
            }
        } finally {
            if (isClosing || !scope.isActive) closePage()
        }
    }

    /** Null when the page cannot be drawn. */
    private suspend fun draw(request: Request): ImageBitmap? =
        try {
            val page = opened(request.subject)
            withContext(worker) { page.preview.draw(request.filter) }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            damaged = request.subject
            null
        }

    private suspend fun opened(subject: PreviewSubject): OpenPage {
        open?.takeIf { it.subject == subject }?.let { return it }
        closePage()
        // A cancelled scope must still receive the page, because only this class can close it. The change of thread
        // back from the worker would drop the page, unless it happens inside NonCancellable.
        return withContext(NonCancellable) {
            withContext(worker) { OpenPage(subject, previews.open(subject.original, subject.shownSize)) }.also { open = it }
        }
    }

    private fun closePage() {
        open?.preview?.close()
        open = null
        isClosing = false
    }
}
