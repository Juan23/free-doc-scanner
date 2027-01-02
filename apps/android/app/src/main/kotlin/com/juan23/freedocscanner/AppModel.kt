package com.juan23.freedocscanner

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.juan23.freedocscanner.engine.AndroidPhoto
import com.juan23.freedocscanner.engine.EnginePreviews
import com.juan23.freedocscanner.engine.PhoneEngine
import com.juan23.freedocscanner.platform.PhoneGallery
import com.juan23.freedocscanner.platform.playSavedSound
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
        application.exportsFolder,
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
        viewModelScope.launch(worker) { deleteLeftFiles(application) }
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
        mutableCapture.value = null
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
        library.captureEnded(end)
        if (end is CaptureEnd.Saved) {
            // The camera covers the other screens until the saved scan is open behind it.
            mutableSaved.value = end
        } else {
            mutableCapture.value = null
            setSound(false)
        }
    }
}

/** Holds each photo until the unfinished scan keeps it. Android can empty the cache folder on a full phone. */
internal val Context.photosFolder: File get() = File(noBackupFilesDir, "photos")

internal fun Context.newPhotoFile(): File {
    photosFolder.mkdirs()
    return File.createTempFile("photo", ".jpg", photosFolder)
}

/** Holds unfinished exports, which backups must not take. */
internal val Context.exportsFolder: File get() = File(noBackupFilesDir, "exports")

/** Version 2.0.0 test builds kept each photo in the cache. */
private const val OLD_CACHED_PHOTO_PREFIX = "photo"

private val OLD_APP_CACHE_FOLDERS = listOf("DocumentScanner", "Camera")

/** The app whose left files are deleted. A save can outlive its model, so a later model of this app must keep its files. */
private var cleanedApp: Application? = null

/** Deletes photos and PDFs that no screen can reach after the system stopped the app, or after an update from the old app. */
@Synchronized
private fun deleteLeftFiles(application: Application) {
    if (cleanedApp === application) return
    cleanedApp = application
    application.photosFolder.deleteRecursively()
    application.exportsFolder.deleteRecursively()
    val cache = application.cacheDir
    cache.listFiles { file -> file.name.startsWith(OLD_CACHED_PHOTO_PREFIX) }?.forEach(File::delete)
    OLD_APP_CACHE_FOLDERS.forEach { File(cache, it).deleteRecursively() }
}
