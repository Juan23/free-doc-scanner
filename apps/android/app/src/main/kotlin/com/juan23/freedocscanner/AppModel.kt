package com.juan23.freedocscanner

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.juan23.freedocscanner.capture.CACHED_PHOTO_PREFIX
import com.juan23.freedocscanner.engine.AndroidPhoto
import com.juan23.freedocscanner.engine.EnginePreviews
import com.juan23.freedocscanner.engine.PhoneEngine
import com.juan23.freedocscanner.platform.PhoneGallery
import com.juan23.freedocscanner.platform.playSavedSound
import com.juan23.freedocscanner.scan.CACHED_PDF_PREFIX
import com.juan23.freedocscanner.scan.CaptureEnd
import com.juan23.freedocscanner.scan.CaptureFlow
import com.juan23.freedocscanner.scan.DefaultFilter
import com.juan23.freedocscanner.scan.Draft
import com.juan23.freedocscanner.scan.DraftStore
import com.juan23.freedocscanner.scan.Notice
import com.juan23.freedocscanner.scan.SavedScanStore
import com.juan23.freedocscanner.scan.ScanLibrary
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Joins the library, the camera and the phone. It outlives a turn of the screen. */
class AppModel(
    application: Application,
    private val playSaved: () -> Unit = { playSavedSound(application) },
) : AndroidViewModel(application) {
    // One lane: two full-size photos at once can take too much memory, and reading a scan finishes interrupted writes.
    val worker = Dispatchers.IO.limitedParallelism(1)
    val previews = EnginePreviews()
    private val engine = PhoneEngine()
    private val scans = SavedScanStore(File(application.filesDir, "scans"))
    private val drafts = DraftStore(application.filesDir)

    val library = ScanLibrary(
        viewModelScope, worker, engine, scans, drafts, DefaultFilter(application.filesDir), PhoneGallery(application),
        application.cacheDir,
    )

    private val mutableCapture = MutableStateFlow<CaptureFlow<AndroidPhoto>?>(null)

    /** Not null while the camera is open. */
    val capture: StateFlow<CaptureFlow<AndroidPhoto>?> = mutableCapture.asStateFlow()

    private val mutableSound = MutableStateFlow(false)

    /** Starts off in each capture, and then stays for the saves of the captured scan. */
    val isSoundOn: StateFlow<Boolean> = mutableSound.asStateFlow()

    private val mutableSaved = MutableStateFlow<CaptureEnd.Saved?>(null)

    /** The scan that the camera just saved, until [savedScanShown]. */
    val saved: StateFlow<CaptureEnd.Saved?> = mutableSaved.asStateFlow()

    init {
        // The process can outlive the last model, and the page versions of this one start from zero.
        PagePictures.forget()
        viewModelScope.launch(worker) { deleteLeftFiles(application.cacheDir) }
        library.load()
        viewModelScope.launch {
            library.state.map { it.notice }.distinctUntilChanged().collect { notice ->
                if (isSoundOn.value && (notice is Notice.PdfSaved || notice is Notice.JpegsSaved)) playSaved()
            }
        }
        viewModelScope.launch {
            library.state.map { it.capture }.distinctUntilChanged().collectLatest { draft -> if (draft != null) capture(draft) }
        }
    }

    fun setSound(on: Boolean) {
        mutableSound.value = on
    }

    fun scanOpenedFromList() = setSound(false)

    fun savedScanShown() {
        mutableSaved.value = null
    }

    /** Photos and PDFs that no screen can reach after the system stopped the app, or after an update from the old app. */
    private fun deleteLeftFiles(cache: File) {
        val prefixes = listOf(CACHED_PHOTO_PREFIX, CACHED_PDF_PREFIX)
        cache.listFiles { file -> prefixes.any(file.name::startsWith) }?.forEach(File::delete)
        OLD_APP_CACHE_FOLDERS.forEach { File(cache, it).deleteRecursively() }
    }

    private suspend fun capture(draft: Draft) {
        val flow = CaptureFlow(viewModelScope, worker, engine, drafts, scans, draft)
        setSound(false)
        mutableCapture.value = flow
        val end = try {
            flow.start()
            checkNotNull(flow.state.first { it.end != null }.end)
        } finally {
            flow.close()
        }
        mutableCapture.value = null
        if (end is CaptureEnd.Saved) mutableSaved.value = end else setSound(false)
        library.captureEnded(end)
    }
}

private val OLD_APP_CACHE_FOLDERS = listOf("DocumentScanner", "Camera")
