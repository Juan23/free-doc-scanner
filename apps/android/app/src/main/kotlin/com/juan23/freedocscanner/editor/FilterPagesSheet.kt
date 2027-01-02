package com.juan23.freedocscanner.editor

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.tappableElement
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.ZeroCornerSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import java.io.File

/**
 * The filter of several selected pages. [page] is the one that shows each choice live, above the sheet, or
 * beside it in a wide window. Give it the whole screen.
 */
@Composable
fun FilterPagesSheet(
    page: EditedPage,
    pageCount: Int,
    thumbnails: Map<FilterKind, ImageBitmap>?,
    preview: PreviewPicture?,
    isBusy: Boolean,
    onPageSpaceChange: (IntSize) -> Unit,
    onPageLoaded: (page: File, version: Int) -> Unit,
    onPreview: (Filter?) -> Unit,
    onFilter: (Filter) -> Unit,
    onUseForNewScans: (Filter) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    snackbarHostState: SnackbarHostState = remember { SnackbarHostState() },
) {
    val livePage: @Composable (Modifier) -> Unit = { space ->
        Box(space) {
            Box(Modifier.fillMaxSize().padding(16.dp).onSizeChanged(onPageSpaceChange)) {
                PageImage(page.file, page.version, null, Modifier.fillMaxSize(), onLoaded = { onPageLoaded(page.file, it) })
                if (preview != null && preview.page == page.file) Image(preview.image, null, Modifier.fillMaxSize())
            }
            SnackbarHost(snackbarHostState, Modifier.align(Alignment.BottomCenter))
        }
    }
    val title: @Composable (Modifier) -> Unit = { space ->
        Text(
            pluralStringResource(R.plurals.filter_pages_title, pageCount, pageCount),
            space.semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
        )
    }
    val choices: @Composable () -> Unit = {
        FilterThumbnails(thumbnails, page.filter?.kind, enabled = !isBusy, onFilter, Modifier.fillMaxWidth())
        val filter = page.filter
        if (filter != null && filter.hasStrength) {
            StrengthSlider(filter, enabled = !isBusy, onPreview, onFilter, Modifier.fillMaxWidth())
        }
        if (filter != null) {
            TextButton({ onUseForNewScans(filter) }, enabled = !isBusy) {
                Text(stringResource(R.string.editor_use_for_new_scans))
            }
        }
    }
    val window = LocalWindowInfo.current.containerSize
    Box(modifier.fillMaxSize()) {
        if (window.width > window.height) SideSheet(livePage, title, choices, onDismiss) else BottomSheet(livePage, title, choices, onDismiss)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BottomSheet(
    livePage: @Composable (Modifier) -> Unit,
    title: @Composable (Modifier) -> Unit,
    choices: @Composable () -> Unit,
    onDismiss: () -> Unit,
) {
    var sheetTop by remember { mutableIntStateOf(0) }
    var ownTop by remember { mutableIntStateOf(0) }
    val sheetState = rememberBottomSheetState(SheetValue.Hidden, enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded))
    val scrim = MaterialTheme.colorScheme.scrim
    val density = LocalDensity.current
    val handleHeight = with(density) { DRAG_HANDLE_HEIGHT.roundToPx() }
    Box(
        Modifier.fillMaxSize().background(scrim.copy(alpha = SCRIM_ALPHA)).onGloballyPositioned { ownTop = it.positionInWindow().y.toInt() },
    ) {
        val above = with(density) { (sheetTop - ownTop).coerceAtLeast(0).toDp() }
        val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)
        livePage(Modifier.fillMaxWidth().height(above).windowInsetsPadding(insets))
    }
    // The page above the sheet stays clear, so the sheet brings no scrim of its own.
    ModalBottomSheet(onDismiss, sheetState = sheetState, scrimColor = scrim.copy(alpha = 0f)) {
        Column(
            Modifier
                .fillMaxWidth()
                .onGloballyPositioned { sheetTop = (it.positionInWindow().y.toInt() - handleHeight).coerceAtLeast(0) }
                .padding(horizontal = 16.dp)
                .padding(bottom = 16.dp),
            Arrangement.spacedBy(12.dp),
            Alignment.CenterHorizontally,
        ) {
            title(Modifier)
            choices()
        }
    }
}

/** Material's modal side sheet, which Compose does not have. */
@Composable
private fun SideSheet(
    livePage: @Composable (Modifier) -> Unit,
    title: @Composable (Modifier) -> Unit,
    choices: @Composable () -> Unit,
    onDismiss: () -> Unit,
) = Dialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    Row(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.scrim.copy(alpha = SCRIM_ALPHA))) {
        val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.Start)
        livePage(
            Modifier
                .weight(1f)
                .fillMaxHeight()
                .pointerInput(onDismiss) { detectTapGestures { onDismiss() } }
                .windowInsetsPadding(insets),
        )
        val shape = MaterialTheme.shapes.large.copy(topEnd = ZeroCornerSize, bottomEnd = ZeroCornerSize)
        // White status icons and navigation buttons stay on the dark scrim, because a light sheet would hide them.
        val systemButtons = WindowInsets.statusBars.union(WindowInsets.tappableElement)
            .only(WindowInsetsSides.Vertical + WindowInsetsSides.End)
        Surface(Modifier.fillMaxHeight().windowInsetsPadding(systemButtons), shape, color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Column(
                Modifier
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.End))
                    .width(SIDE_SHEET_WIDTH)
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                Arrangement.spacedBy(12.dp),
                Alignment.CenterHorizontally,
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    title(Modifier.weight(1f))
                    IconButton(onDismiss) { Icon(painterResource(R.drawable.ic_close), stringResource(R.string.editor_close)) }
                }
                choices()
            }
        }
    }
}

private const val SCRIM_ALPHA = 0.8f
private val DRAG_HANDLE_HEIGHT = 48.dp
private val SIDE_SHEET_WIDTH = 320.dp
