package com.juan23.freedocscanner.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.UnfinishedScan
import com.juan23.freedocscanner.theme.isTurnedPhone
import kotlinx.coroutines.delay

private const val LOADING_DELAY_MS = 1_000L

/** The saved scans, newest first. [onDiscard] runs after the user has confirmed. */
@Composable
fun ScansScreen(
    state: LibraryState,
    onStartScan: () -> Unit,
    onOpenScan: (Scan) -> Unit,
    onResume: () -> Unit,
    onDiscard: () -> Unit,
    onReload: () -> Unit,
    modifier: Modifier = Modifier,
    snackbarHostState: SnackbarHostState = remember { SnackbarHostState() },
) {
    val isTurned = isTurnedPhone()
    val scrollBehavior =
        if (isTurned) TopAppBarDefaults.pinnedScrollBehavior() else TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val gridState = rememberLazyGridState()
    val isAtTop by remember { derivedStateOf { !gridState.canScrollBackward } }
    OnNewTopItem(state) {
        gridState.scrollToItem(0)
        scrollBehavior.state.heightOffset = 0f
        scrollBehavior.state.contentOffset = 0f
    }
    Scaffold(
        modifier = modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        topBar = {
            val title: @Composable () -> Unit = { Text(stringResource(R.string.library_scans)) }
            if (isTurned) TopAppBar(title, scrollBehavior = scrollBehavior)
            else LargeFlexibleTopAppBar(title, scrollBehavior = scrollBehavior)
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                text = { Text(stringResource(R.string.library_scan)) },
                // The button hides its text from TalkBack, so the icon carries the label.
                icon = { Icon(painterResource(R.drawable.ic_document_scanner), stringResource(R.string.library_scan)) },
                onClick = onStartScan,
                expanded = isAtTop,
            )
        },
    ) { bars ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(CARD_MIN_WIDTH),
            state = gridState,
            contentPadding = gridPadding(bars, bottomRoom = FLOATING_BUTTON_ROOM),
            horizontalArrangement = Arrangement.spacedBy(GRID_GAP),
            verticalArrangement = Arrangement.spacedBy(GRID_GAP),
        ) {
            state.unfinished?.let { unfinished ->
                fullWidthItem("unfinished") { UnfinishedScanCard(unfinished, onResume, onDiscard, onRetry = onReload) }
            }
            if (state.hasHiddenPages) {
                fullWidthItem("hidden") {
                    MessageCard(stringResource(R.string.library_hidden_pages)) {
                        OutlinedButton(onReload) { Text(stringResource(R.string.library_retry)) }
                    }
                }
            }
            when {
                state.scans.isNotEmpty() -> items(state.scans, key = Scan::id) { scan ->
                    ScanCard(scan, version = state.pageVersions[scan.pages.first()] ?: 0, onClick = { onOpenScan(scan) })
                }
                state.isLoading -> fullWidthItem("loading") { Loading() }
                else -> fullWidthItem("empty") { NoScans() }
            }
        }
    }
}

/** Runs [show] when a card or a newer scan comes in at the top, where the grid would keep it out of sight. */
@Composable
private fun OnNewTopItem(state: LibraryState, show: suspend () -> Unit) {
    val cards = listOf(state.unfinished != null, state.hasHiddenPages).count { it }
    val newest = state.scans.firstOrNull()?.id?.toLongOrNull() ?: 0
    var seenCards by rememberSaveable { mutableIntStateOf(0) }
    var seenNewest by rememberSaveable { mutableLongStateOf(0) }
    LaunchedEffect(cards, newest) {
        // The newest scan loads first, so the first one seen is not new.
        val hasNewScan = seenNewest > 0 && newest > seenNewest
        val hasNewItem = cards > seenCards || hasNewScan
        seenCards = cards
        seenNewest = maxOf(seenNewest, newest)
        if (hasNewItem) show()
    }
}

private fun LazyGridScope.fullWidthItem(key: String, content: @Composable () -> Unit) =
    item(key, span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun ScanCard(scan: Scan, version: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Card(onClick, modifier) {
        PageImage(
            file = scan.pages.first(),
            version = version,
            contentDescription = null,
            modifier = Modifier.fillMaxWidth().aspectRatio(PAGE_ASPECT_RATIO),
        )
        Column(Modifier.padding(12.dp)) {
            Text(
                scanTitle(LocalContext.current, scan),
                style = MaterialTheme.typography.titleSmall,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                pluralStringResource(R.plurals.library_pages, scan.pages.size, scan.pages.size),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** [onDiscard] runs after the user has confirmed. [onRetry] reads the unfinished scan again. */
@Composable
fun UnfinishedScanCard(
    unfinished: UnfinishedScan,
    onResume: () -> Unit,
    onDiscard: () -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var isAskingToDiscard by rememberSaveable { mutableStateOf(false) }
    val title = stringResource(
        if (unfinished == UnfinishedScan.Unreadable) R.string.library_unfinished_unreadable
        else R.string.library_unfinished,
    )
    val detail = when (unfinished) {
        is UnfinishedScan.Ready -> unfinished.draft.pages.size.let { pluralStringResource(R.plurals.library_pages, it, it) }
        UnfinishedScan.TargetDeleted -> stringResource(R.string.library_unfinished_target_deleted)
        UnfinishedScan.Unreadable -> null
    }
    MessageCard(title, modifier, detail) {
        when (unfinished) {
            is UnfinishedScan.Ready -> FilledTonalButton(onResume) { Text(stringResource(R.string.library_resume)) }
            UnfinishedScan.Unreadable -> FilledTonalButton(onRetry) { Text(stringResource(R.string.library_retry)) }
            UnfinishedScan.TargetDeleted -> Unit
        }
        OutlinedButton({ isAskingToDiscard = true }) { Text(stringResource(R.string.library_discard)) }
    }
    if (isAskingToDiscard) {
        DiscardUnfinishedDialog(unfinished, onDiscard, onDismiss = { isAskingToDiscard = false })
    }
}

@Composable
private fun MessageCard(
    title: String,
    modifier: Modifier = Modifier,
    detail: String? = null,
    actions: @Composable () -> Unit,
) {
    OutlinedCard(modifier.widthIn(max = MESSAGE_MAX_WIDTH).fillMaxWidth()) {
        val text: @Composable (Modifier) -> Unit = { space ->
            Column(space, Arrangement.spacedBy(4.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (isTurnedPhone()) {
            Row(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                text(Modifier.weight(1f))
                actions()
            }
        } else {
            Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                text(Modifier)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { actions() }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Loading(modifier: Modifier = Modifier) {
    var isShown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(LOADING_DELAY_MS)
        isShown = true
    }
    Box(modifier.fillMaxWidth().padding(vertical = EMPTY_STATE_MARGIN), contentAlignment = Alignment.Center) {
        if (isShown) LoadingIndicator()
    }
}

@Composable
private fun NoScans(modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(vertical = EMPTY_STATE_MARGIN),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(
            painterResource(R.drawable.ic_document_scanner),
            contentDescription = null,
            modifier = Modifier.size(48.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            stringResource(R.string.library_no_scans),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

private val EMPTY_STATE_MARGIN = 96.dp
private val MESSAGE_MAX_WIDTH = 560.dp
private val FLOATING_BUTTON_ROOM = 88.dp
