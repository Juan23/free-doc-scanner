package com.juan23.freedocscanner

import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import com.juan23.freedocscanner.capture.PhoneCapture
import com.juan23.freedocscanner.editor.EditedPage
import com.juan23.freedocscanner.editor.FilterPagesSheet
import com.juan23.freedocscanner.editor.PageEditing
import com.juan23.freedocscanner.editor.PageEditorScreen
import com.juan23.freedocscanner.editor.THUMBNAIL_SIZE
import com.juan23.freedocscanner.editor.sharedFilter
import com.juan23.freedocscanner.library.LibraryHaptics
import com.juan23.freedocscanner.library.LibraryProblemDialog
import com.juan23.freedocscanner.library.LibraryProgress
import com.juan23.freedocscanner.library.ManagePagesScreen
import com.juan23.freedocscanner.library.NoticeSnackbar
import com.juan23.freedocscanner.library.ScanDetailScreen
import com.juan23.freedocscanner.library.ScansScreen
import com.juan23.freedocscanner.scan.LibraryProblem
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.theme.PhotoTheme
import java.io.File

@Composable
fun ScannerApp(model: AppModel, modifier: Modifier = Modifier) {
    val library = model.library
    val state by library.state.collectAsStateWithLifecycle()
    val capture by model.capture.collectAsStateWithLifecycle()
    val saved by model.saved.collectAsStateWithLifecycle()
    val exports = rememberExports(library)
    val places = rememberPlaces()
    LaunchedEffect(saved) {
        places.showSaved(saved ?: return@LaunchedEffect)
        model.savedScanShown()
    }
    val screens = rememberSaveableStateHolder()
    capture?.let { flow ->
        val isSoundOn by model.isSoundOn.collectAsStateWithLifecycle()
        PhotoTheme { PhoneCapture(flow, isSoundOn, model::setSound, modifier) }
        return
    }
    screens.SaveableStateProvider("screens") { Screens(model, state, places, exports, modifier) }
    LibraryProgress(state.activity)
    LibraryHaptics(state)
    state.problem?.let { problem ->
        LibraryProblemDialog(
            problem,
            state.unfinished,
            state.isStorageFull,
            onRetry = if (problem == LibraryProblem.ScansNotLoaded) library::load else exports.retry(problem, state),
            library::resume,
            library::discardUnfinished,
            library::dismissProblem,
        )
    }
}

@Composable
private fun Screens(
    model: AppModel,
    state: LibraryState,
    places: Places,
    exports: Exports,
    modifier: Modifier = Modifier,
) {
    val library = model.library
    val snackbar = remember { SnackbarHostState() }
    NoticeSnackbar(state.notice, snackbar, library::dismissNotice)
    NavDisplay(
        places.open,
        modifier,
        onBack = { places.close() },
        entryDecorators = listOf(rememberSaveableStateHolderNavEntryDecorator(), rememberViewModelStoreNavEntryDecorator()),
        entryProvider = entryProvider {
            entry<Place.Scans> { place ->
                ScansScreen(
                    state = state,
                    onStartScan = { library.startCapture() },
                    onOpenScan = {
                        model.scanOpenedFromList()
                        places.open(place, Place.Detail(it.id))
                    },
                    onResume = library::resume,
                    onDiscard = library::discardUnfinished,
                    onReload = library::load,
                    snackbarHostState = snackbar,
                )
            }
            entry<Place.Detail> { place ->
                WithScan(state, place, places) { scan, isBusy ->
                    Detail(model, state, scan, isBusy, place, places, exports, snackbar)
                }
            }
            entry<Place.ManagePages> { place ->
                WithScan(state, place, places) { scan, isBusy ->
                    ManagePagesScreen(
                        scan = scan,
                        pageVersions = state.pageVersions,
                        isBusy = isBusy,
                        onBack = { places.close(place) },
                        onMovePage = { page, to -> library.movePage(scan, page, to) },
                        onDeletePage = { library.deletePage(scan, it) },
                        snackbarHostState = snackbar,
                    )
                }
            }
            entry<Place.Editor> { place ->
                WithScan(state, place, places) { scan, isBusy ->
                    PhotoTheme { Editor(model, state, scan, isBusy, place, exports, snackbar, onClose = { places.close(place) }) }
                }
            }
        },
    )
}

/** Closes the screens of a scan that is gone. Its last state stays while they move away, and is busy until then. */
@Composable
internal fun WithScan(
    state: LibraryState,
    place: Place.InScan,
    places: Places,
    content: @Composable (scan: Scan, isBusy: Boolean) -> Unit,
) {
    val scan = state.scan(place.scanId)
    var last by remember { mutableStateOf(scan) }
    val isGone = state.isGone(place.scanId)
    LaunchedEffect(scan, isGone) {
        if (scan != null) last = scan
        if (isGone) places.closeScan(place.scanId)
    }
    (scan ?: last)?.let { content(it, state.isBusy || scan == null) }
}

@Composable
private fun rememberEditing(model: AppModel): PageEditing =
    viewModel { PageEditing(model.library, model.worker, model.previews) }

@Composable
@ReadOnlyComposable
private fun thumbnailPixels(): IntSize = with(LocalDensity.current) {
    IntSize(THUMBNAIL_SIZE.width.roundToPx(), THUMBNAIL_SIZE.height.roundToPx())
}

@Composable
private fun Detail(
    model: AppModel,
    state: LibraryState,
    scan: Scan,
    isBusy: Boolean,
    place: Place.Detail,
    places: Places,
    exports: Exports,
    snackbar: SnackbarHostState,
) {
    val library = model.library
    var filteredPaths by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val filtered = scan.pages.filter { it.path in filteredPaths }
    val coveredSnackbar = remember { SnackbarHostState() }
    ScanDetailScreen(
        scan = scan,
        pageVersions = state.pageVersions,
        isBusy = isBusy,
        onBack = { places.close(place) },
        onOpenPage = { places.open(place, Place.Editor(scan.id, it, isNewScan = false)) },
        onAddPages = { library.startCapture(scan) },
        onRename = { library.rename(scan, it) },
        onManagePages = { places.open(place, Place.ManagePages(scan.id)) },
        onDeleteScan = { library.delete(scan) },
        onFilterPages = { pages -> filteredPaths = pages.map(File::getPath) },
        onSaveJpeg = { exports.saveJpegs(scan, it) },
        onSavePdf = { exports.savePdf(scan, it) },
        snackbarHostState = if (filtered.isEmpty()) snackbar else coveredSnackbar,
    )
    if (filtered.isNotEmpty()) FilterSheet(model, state, scan, filtered, snackbar, onDismiss = { filteredPaths = emptyList() })
}

@Composable
private fun FilterSheet(
    model: AppModel,
    state: LibraryState,
    scan: Scan,
    pages: List<File>,
    snackbar: SnackbarHostState,
    onDismiss: () -> Unit,
) {
    val editing = rememberEditing(model)
    val stored by editing.stored.collectAsStateWithLifecycle()
    val preview by editing.preview.collectAsStateWithLifecycle()
    val thumbnails by editing.thumbnails.collectAsStateWithLifecycle()
    val thumbnailSize = thumbnailPixels()
    val shown = pages.first()
    LaunchedEffect(pages) {
        editing.read(pages)
        editing.showThumbnails(shown, thumbnailSize)
    }
    FilterPagesSheet(
        page = editedPage(shown, state, stored).copy(filter = stored.sharedFilter(pages)),
        pageCount = pages.size,
        thumbnails = thumbnails[shown],
        preview = preview,
        isBusy = state.isBusy,
        onPageSpaceChange = { editing.pageSpace = it },
        onPageLoaded = editing::pageLoaded,
        onPreview = { editing.preview(shown, it) },
        onFilter = { editing.apply(scan, pages, shown, it) },
        onUseForNewScans = model.library::useForNewScans,
        onDismiss = {
            editing.closePhotos()
            onDismiss()
        },
        snackbarHostState = snackbar,
    )
}

@Composable
private fun Editor(
    model: AppModel,
    state: LibraryState,
    scan: Scan,
    isBusy: Boolean,
    place: Place.Editor,
    exports: Exports,
    snackbar: SnackbarHostState,
    onClose: () -> Unit,
) {
    val editing = rememberEditing(model)
    val stored by editing.stored.collectAsStateWithLifecycle()
    val preview by editing.preview.collectAsStateWithLifecycle()
    val thumbnails by editing.thumbnails.collectAsStateWithLifecycle()
    val thumbnailSize = thumbnailPixels()
    var index by rememberSaveable { mutableIntStateOf(place.firstPage) }
    val shown = scan.pages[index.coerceIn(scan.pages.indices)]
    LaunchedEffect(scan.pages) { editing.read(scan.pages) }
    LaunchedEffect(shown, shown in stored) {
        if (shown in stored) editing.showThumbnails(shown, thumbnailSize)
    }
    PageEditorScreen(
        pages = scan.pages.map { editedPage(it, state, stored) },
        page = scan.pages.indexOf(shown),
        thumbnails = thumbnails[shown],
        preview = preview,
        isBusy = isBusy,
        isNewScan = place.isNewScan,
        onPageChange = { index = it },
        onPageSpaceChange = { editing.pageSpace = it },
        onPageLoaded = editing::pageLoaded,
        onPreview = { editing.preview(shown, it) },
        onFilter = { editing.apply(scan, listOf(shown), shown, it) },
        onApplyToAll = { editing.apply(scan, scan.pages, shown, it) },
        onRotate = { editing.rotate(shown, thumbnailSize) },
        onUseForNewScans = model.library::useForNewScans,
        onSaveJpeg = { exports.saveJpegs(scan, scan.pages) },
        onSavePdf = { exports.savePdf(scan, scan.pages) },
        onClose = onClose,
        snackbarHost = { SnackbarHost(snackbar) },
    )
}

private fun editedPage(page: File, state: LibraryState, stored: Map<File, PageEditing.Stored>): EditedPage =
    EditedPage(page, state.pageVersions[page] ?: 0, stored[page]?.original, stored[page]?.filter)
