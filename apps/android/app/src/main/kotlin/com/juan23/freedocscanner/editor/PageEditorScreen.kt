package com.juan23.freedocscanner.editor

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import java.io.File

/**
 * A stored page as the editor shows it. [original] is its untouched photo when the app keeps one, and
 * [filter] the filter that it has.
 */
data class EditedPage(val file: File, val version: Int, val original: File?, val filter: Filter?)

/**
 * The pages of one scan, one at a time, with the filter, strength and rotation of the page in view.
 * [preview] is drawn over its page only. A new one-page scan has the two save buttons.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PageEditorScreen(
    pages: List<EditedPage>,
    page: Int,
    thumbnails: Map<FilterKind, ImageBitmap>?,
    preview: PreviewPicture?,
    isBusy: Boolean,
    isNewScan: Boolean,
    onPageChange: (Int) -> Unit,
    onPageSpaceChange: (IntSize) -> Unit,
    onPageLoaded: (page: File, version: Int) -> Unit,
    onPreview: (Filter?) -> Unit,
    onFilter: (Filter) -> Unit,
    onApplyToAll: (Filter) -> Unit,
    onRotate: () -> Unit,
    onUseForNewScans: (Filter) -> Unit,
    onSaveJpeg: () -> Unit,
    onSavePdf: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    snackbarHost: @Composable () -> Unit = {},
) {
    val shown = pages.getOrNull(page) ?: return
    var isComparing by rememberSaveable(shown.file) { mutableStateOf(false) }
    var isStrengthOpen by rememberSaveable { mutableStateOf(false) }
    val tools: @Composable (Modifier) -> Unit = { space ->
        Column(space.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            val filter = shown.filter
            if (isStrengthOpen && filter != null && filter.hasStrength) {
                StrengthSlider(
                    filter,
                    enabled = !isBusy,
                    onPreview = {
                        isComparing = false
                        onPreview(it)
                    },
                    onFilter = onFilter,
                    Modifier.fillMaxWidth(),
                )
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                BeforeAfter(
                    isComparing,
                    canCompare = shown.original != null,
                    onChange = {
                        isComparing = it
                        if (it) onPreview(null)
                    },
                )
                Spacer(Modifier.weight(1f))
                IconButton(onRotate, enabled = !isBusy) {
                    Icon(painterResource(R.drawable.ic_rotate_90_degrees_cw), stringResource(R.string.editor_rotate))
                }
                IconToggleButton(isStrengthOpen && filter.hasStrength, { isStrengthOpen = it }, enabled = !isBusy && filter.hasStrength) {
                    Icon(painterResource(R.drawable.ic_tune), stringResource(R.string.editor_strength))
                }
                if (filter != null && pages.size > 1) {
                    IconButton({ onApplyToAll(filter) }, enabled = !isBusy) {
                        val label = pluralStringResource(R.plurals.editor_apply_to_all, pages.size, pages.size)
                        Icon(painterResource(R.drawable.ic_copy_all), label)
                    }
                }
            }
            FilterThumbnails(
                thumbnails,
                shown.filter?.kind,
                enabled = !isBusy,
                onFilter = {
                    isComparing = false
                    onFilter(it)
                },
                Modifier.fillMaxWidth(),
            )
            if (isNewScan) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                    OutlinedButton(onSaveJpeg, enabled = !isBusy) { Text(stringResource(R.string.editor_save_jpeg)) }
                    Button(onSavePdf, enabled = !isBusy) { Text(stringResource(R.string.editor_save_pdf)) }
                }
            }
        }
    }
    BoxWithConstraints(modifier) {
        val isWide = maxWidth > maxHeight
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { if (pages.size > 1) Text(stringResource(R.string.page_of_pages, page + 1, pages.size)) },
                    navigationIcon = {
                        IconButton(onClose) { Icon(painterResource(R.drawable.ic_close), stringResource(R.string.editor_close)) }
                    },
                    actions = { MoreMenu(shown.filter, enabled = !isBusy, onUseForNewScans) },
                )
            },
            bottomBar = {
                if (isWide) return@Scaffold
                val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)
                tools(Modifier.fillMaxWidth().windowInsetsPadding(insets))
            },
            snackbarHost = snackbarHost,
        ) { bars ->
            val sides = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)
            Row(Modifier.fillMaxSize().padding(bars).windowInsetsPadding(sides)) {
                Pages(
                    pages,
                    page,
                    preview,
                    isComparing,
                    canSwipe = !isBusy,
                    onPageChange,
                    onPageSpaceChange,
                    onPageLoaded,
                    Modifier.weight(1f).fillMaxHeight(),
                )
                if (isWide) tools(Modifier.width(WIDE_TOOLS_WIDTH).fillMaxHeight().verticalScroll(rememberScrollState()))
            }
        }
    }
}

@Composable
private fun Pages(
    pages: List<EditedPage>,
    page: Int,
    preview: PreviewPicture?,
    isComparing: Boolean,
    canSwipe: Boolean,
    onPageChange: (Int) -> Unit,
    onPageSpaceChange: (IntSize) -> Unit,
    onPageLoaded: (page: File, version: Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val pager = rememberPagerState(initialPage = page) { pages.size }
    var zoom by remember(page) { mutableStateOf(PageZoom()) }
    var isHeld by remember(page) { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val currentOnPageChange by rememberUpdatedState(onPageChange)
    LaunchedEffect(pager.settledPage) {
        if (pager.settledPage != page) currentOnPageChange(pager.settledPage)
    }
    LaunchedEffect(page) {
        if (pager.settledPage != page) pager.scrollToPage(page)
    }
    HorizontalPager(
        pager,
        modifier.onSizeChanged(onPageSpaceChange),
        userScrollEnabled = canSwipe && !zoom.isZoomed,
        key = { pages[it].file.path },
    ) { index ->
        val item = pages[index]
        val isInView = index == page
        val label = stringResource(R.string.page_number, index + 1)
        val original = item.original
        ZoomablePage(
            if (isInView) zoom else PageZoom(),
            onZoomChange = { if (isInView) zoom = it },
            onHoldChange = { isHolding ->
                isHeld = isHolding && isInView && original != null
                if (isHeld) haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            },
            Modifier.fillMaxSize(),
        ) {
            PageImage(item.file, item.version, label, Modifier.fillMaxSize(), onLoaded = { onPageLoaded(item.file, it) })
            if (preview != null && preview.page == item.file) Image(preview.image, null, Modifier.fillMaxSize())
            // Over the page, which stays in sight while the photo loads.
            if (isInView && (isComparing || isHeld) && original != null) {
                PageImage(original, item.version, contentDescription = null, Modifier.fillMaxSize())
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun BeforeAfter(isComparing: Boolean, canCompare: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier, Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
        ToggleButton(
            checked = isComparing,
            onCheckedChange = { onChange(true) },
            modifier = Modifier.semantics { role = Role.RadioButton },
            enabled = canCompare,
            shapes = ButtonGroupDefaults.connectedLeadingButtonShapes(),
        ) { Text(stringResource(R.string.editor_before)) }
        ToggleButton(
            checked = !isComparing,
            onCheckedChange = { onChange(false) },
            modifier = Modifier.semantics { role = Role.RadioButton },
            shapes = ButtonGroupDefaults.connectedTrailingButtonShapes(),
        ) { Text(stringResource(R.string.editor_after)) }
    }
}

@Composable
private fun MoreMenu(filter: Filter?, enabled: Boolean, onUseForNewScans: (Filter) -> Unit) {
    var isOpen by remember { mutableStateOf(false) }
    Box {
        IconButton({ isOpen = true }) { Icon(painterResource(R.drawable.ic_more_vert), stringResource(R.string.editor_more)) }
        DropdownMenu(isOpen, { isOpen = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.editor_use_for_new_scans)) },
                onClick = {
                    isOpen = false
                    filter?.let(onUseForNewScans)
                },
                enabled = enabled && filter != null,
            )
        }
    }
}

private val WIDE_TOOLS_WIDTH = 360.dp
