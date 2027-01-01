package com.juan23.freedocscanner.editor

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.juan23.freedocscanner.FilterPreviews
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.PageFiles
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.ScanLibrary
import com.juan23.freedocscanner.scan.Turns
import java.io.File
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The filters, the turns and the live preview of the pages that one screen edits. Call it on the main thread. */
class PageEditing(
    private val library: ScanLibrary,
    private val worker: CoroutineContext,
    private val previews: FilterPreviews,
) : ViewModel() {
    /** What the files beside a page say about it. */
    data class Stored(val original: File?, val filter: Filter?)

    private val turns = Turns()
    private val live = LivePreview(viewModelScope, worker, previews)
    private val mutableStored = MutableStateFlow<Map<File, Stored>>(emptyMap())
    private val mutableThumbnails = MutableStateFlow<Map<File, Map<FilterKind, ImageBitmap>>>(emptyMap())
    private var drawingThumbnails: Job? = null

    /** The space on screen for a page. */
    var pageSpace = IntSize.Zero

    val preview: StateFlow<PreviewPicture?> = live.picture
    val stored: StateFlow<Map<File, Stored>> = mutableStored.asStateFlow()

    /** The pages seen last with each filter. */
    val thumbnails: StateFlow<Map<File, Map<FilterKind, ImageBitmap>>> = mutableThumbnails.asStateFlow()

    suspend fun read(pages: List<File>) {
        val read = withContext(worker) { pages.associateWith { Stored(PageFiles.originalOf(it), PageFiles.filterOf(it)) } }
        mutableStored.update { it + read }
    }

    /** Draws the thumbnails of [page], which [read] has read, unless they are there. */
    fun showThumbnails(page: File, size: IntSize) {
        drawingThumbnails?.cancel()
        if (page in mutableThumbnails.value) return
        drawingThumbnails = viewModelScope.launch {
            val drawn = try {
                withContext(worker) {
                    previews.open(photoOf(page), size).use { open -> FilterKind.entries.associateWith { open.draw(Filter(it)) } }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                return@launch
            }
            mutableThumbnails.update { (it.toList() + (page to drawn)).takeLast(KEPT_THUMBNAILS).toMap() }
        }
    }

    /** Null takes the preview away. */
    fun preview(page: File, filter: Filter?) {
        if (filter == null) live.hide()
        else if (pageSpace != IntSize.Zero) live.show(PreviewSubject(page, photoOf(page), pageSpace), filter)
    }

    fun pageLoaded(page: File, version: Int) = live.pageLoaded(page, version)

    /** Gives [pages] the filter. [shown] is the page in view, which has the new look at once. */
    fun apply(scan: Scan, pages: List<File>, shown: File, filter: Filter) {
        if (library.state.value.isBusy) return
        val version = library.state.value.versionOf(shown)
        preview(shown, filter)
        live.keepUntilLoaded(version)
        mutableStored.update { stored ->
            stored + pages.associateWith { Stored(stored[it]?.original, filter) }
        }
        library.applyFilter(scan, pages, filter)
        afterwards { state ->
            if (state.versionOf(shown) == version) live.hide()
            read(pages)
        }
    }

    fun rotate(page: File, thumbnailSize: IntSize) {
        if (library.state.value.isBusy) return
        closePhotos()
        library.rotate(page, turns)
        afterwards { showThumbnails(page, thumbnailSize) }
    }

    /** Frees the page in memory. The next preview opens it again. */
    fun closePhotos() {
        live.close()
        drawingThumbnails?.cancel()
        mutableThumbnails.value = emptyMap()
    }

    override fun onCleared() = live.close()

    private fun photoOf(page: File): File = mutableStored.value[page]?.original ?: page

    private fun afterwards(action: suspend (LibraryState) -> Unit) {
        viewModelScope.launch { action(library.state.first { !it.isBusy }) }
    }

    private companion object {
        const val KEPT_THUMBNAILS = 5
    }
}

/** The filter that all of [pages] have, or null when they differ or one has no record. */
fun Map<File, PageEditing.Stored>.sharedFilter(pages: List<File>): Filter? =
    pages.map { this[it]?.filter }.distinct().singleOrNull()

private fun LibraryState.versionOf(page: File): Int = pageVersions[page] ?: 0
