package com.juan23.freedocscanner.library

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FlexibleBottomAppBar
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Scan
import java.io.File

/**
 * The pages of one scan. A long press or Select starts a selection.
 * The save and filter callbacks get the pages in the order of the scan. [onOpenPage] gets an index from 0.
 * [onDeleteScan] runs after the user has confirmed.
 */
@Composable
fun ScanDetailScreen(
    scan: Scan,
    pageVersions: Map<File, Int>,
    isBusy: Boolean,
    onBack: () -> Unit,
    onOpenPage: (Int) -> Unit,
    onAddPages: () -> Unit,
    onRename: (String) -> Unit,
    onManagePages: () -> Unit,
    onDeleteScan: () -> Unit,
    onFilterPages: (List<File>) -> Unit,
    onSaveJpeg: (List<File>) -> Unit,
    onSavePdf: (List<File>) -> Unit,
    modifier: Modifier = Modifier,
    snackbarHostState: SnackbarHostState = remember { SnackbarHostState() },
) {
    // Null outside a selection.
    var selectedPaths by rememberSaveable { mutableStateOf<Set<String>?>(null) }
    var isRenaming by rememberSaveable { mutableStateOf(false) }
    var isAskingToDelete by rememberSaveable { mutableStateOf(false) }
    val selection = selectedPaths
    val selectedPages = scan.pages.filter { selection != null && it.path in selection }
    val toggle = { page: File ->
        val paths = selection.orEmpty()
        selectedPaths = if (page.path in paths) paths - page.path else paths + page.path
    }
    BackHandler(enabled = selection != null) { selectedPaths = null }

    val scrollBehavior = TopAppBarDefaults.pinnedScrollBehavior()
    Scaffold(
        modifier = modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        topBar = {
            if (selection == null) {
                DetailTopBar(
                    title = scanTitle(LocalContext.current, scan),
                    isBusy = isBusy,
                    scrollBehavior = scrollBehavior,
                    onBack = onBack,
                    onSelect = { selectedPaths = emptySet() },
                    onRename = { isRenaming = true },
                    onManagePages = onManagePages,
                    onDeleteScan = { isAskingToDelete = true },
                )
            } else {
                SelectionTopBar(
                    count = selectedPages.size,
                    scrollBehavior = scrollBehavior,
                    onClose = { selectedPaths = null },
                    onSelectAll = { selectedPaths = scan.pages.map(File::getPath).toSet() },
                )
            }
        },
        bottomBar = {
            val pages = if (selection == null) scan.pages else selectedPages
            val canAct = !isBusy && pages.isNotEmpty()
            FlexibleBottomAppBar {
                // Large text can make the buttons wider than a small phone.
                Row(
                    Modifier.weight(1f).horizontalScroll(rememberScrollState(), reverseScrolling = true),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                ) {
                    if (selection != null) {
                        TextButton({ onFilterPages(pages) }, enabled = canAct) { ButtonLabel(R.string.library_filter) }
                    }
                    FilledTonalButton({ onSaveJpeg(pages) }, enabled = canAct) { ButtonLabel(R.string.library_save_jpeg) }
                    Button({ onSavePdf(pages) }, enabled = canAct) { ButtonLabel(R.string.library_save_pdf) }
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
    ) { bars ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(PAGE_MIN_WIDTH),
            contentPadding = gridPadding(bars),
            horizontalArrangement = Arrangement.spacedBy(GRID_GAP),
            verticalArrangement = Arrangement.spacedBy(GRID_GAP),
        ) {
            itemsIndexed(scan.pages, key = { _, page -> page.path }) { index, page ->
                PageTile(
                    page = page,
                    version = pageVersions[page] ?: 0,
                    number = index + 1,
                    isSelected = if (selection == null) null else page.path in selection,
                    enabled = !isBusy,
                    onClick = { if (selection == null) onOpenPage(index) else toggle(page) },
                    onLongClick = { toggle(page) },
                )
            }
            if (selection == null) {
                item("add") { AddPagesTile(onAddPages, enabled = !isBusy) }
            }
        }
    }

    if (isRenaming) {
        RenameDialog(
            name = scan.name,
            onRename = onRename,
            onDismiss = { isRenaming = false },
        )
    }
    if (isAskingToDelete) DeleteScanDialog(onDeleteScan, onDismiss = { isAskingToDelete = false })
}

@Composable
private fun DetailTopBar(
    title: String,
    isBusy: Boolean,
    scrollBehavior: TopAppBarScrollBehavior,
    onBack: () -> Unit,
    onSelect: () -> Unit,
    onRename: () -> Unit,
    onManagePages: () -> Unit,
    onDeleteScan: () -> Unit,
) {
    var isMenuOpen by remember { mutableStateOf(false) }
    val choose = { action: () -> Unit -> isMenuOpen = false; action() }
    TopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = {
            IconButton(onBack) { Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.library_back)) }
        },
        actions = {
            TextButton(onSelect, enabled = !isBusy) { Text(stringResource(R.string.library_select)) }
            Box {
                IconButton({ isMenuOpen = true }, enabled = !isBusy) {
                    Icon(painterResource(R.drawable.ic_more_vert), stringResource(R.string.library_more))
                }
                DropdownMenu(isMenuOpen, onDismissRequest = { isMenuOpen = false }) {
                    DropdownMenuItem({ Text(stringResource(R.string.library_rename)) }, { choose(onRename) }, enabled = !isBusy)
                    DropdownMenuItem(
                        { Text(stringResource(R.string.library_manage_pages)) },
                        { choose(onManagePages) },
                        enabled = !isBusy,
                    )
                    DropdownMenuItem(
                        { Text(stringResource(R.string.library_delete_scan)) },
                        { choose(onDeleteScan) },
                        enabled = !isBusy,
                    )
                }
            }
        },
        scrollBehavior = scrollBehavior,
    )
}

@Composable
private fun SelectionTopBar(
    count: Int,
    scrollBehavior: TopAppBarScrollBehavior,
    onClose: () -> Unit,
    onSelectAll: () -> Unit,
) = TopAppBar(
    title = { Text(stringResource(R.string.library_selected, count), maxLines = 1, overflow = TextOverflow.Ellipsis) },
    navigationIcon = {
        IconButton(onClose) { Icon(painterResource(R.drawable.ic_close), stringResource(R.string.library_close_selection)) }
    },
    actions = { TextButton(onSelectAll) { Text(stringResource(R.string.library_select_all)) } },
    scrollBehavior = scrollBehavior,
)

@Composable
private fun ButtonLabel(@StringRes text: Int) = Text(stringResource(text), maxLines = 1, softWrap = false)

/** [isSelected] is null outside a selection. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PageTile(
    page: File,
    version: Int,
    number: Int,
    isSelected: Boolean?,
    enabled: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = stringResource(R.string.library_page, number)
    val shape = MaterialTheme.shapes.medium
    val outline =
        if (isSelected == true) BorderStroke(SELECTED_BORDER, MaterialTheme.colorScheme.primary)
        else BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(PAGE_ASPECT_RATIO)
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(outline, shape)
            .combinedClickable(enabled = enabled, onLongClick = onLongClick, onClick = onClick)
            .semantics {
                contentDescription = label
                if (isSelected != null) {
                    role = Role.Checkbox
                    selected = isSelected
                }
            },
    ) {
        PageImage(page, version, contentDescription = null, Modifier.fillMaxSize().padding(SELECTED_BORDER))
        if (isSelected == true) {
            Icon(
                painterResource(R.drawable.ic_check_circle),
                contentDescription = null,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .background(MaterialTheme.colorScheme.surface, CircleShape),
                tint = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun AddPagesTile(onClick: () -> Unit, enabled: Boolean, modifier: Modifier = Modifier) {
    OutlinedCard(onClick, modifier.fillMaxWidth().aspectRatio(PAGE_ASPECT_RATIO), enabled = enabled) {
        Column(
            Modifier.fillMaxSize().padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(painterResource(R.drawable.ic_add), contentDescription = null)
            Text(
                stringResource(R.string.library_add_pages),
                style = MaterialTheme.typography.labelLarge,
                textAlign = TextAlign.Center,
            )
        }
    }
}

private val PAGE_MIN_WIDTH = 104.dp
private val SELECTED_BORDER = 3.dp
