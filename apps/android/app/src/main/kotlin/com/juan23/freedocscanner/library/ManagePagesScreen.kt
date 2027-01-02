package com.juan23.freedocscanner.library

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.core.view.HapticFeedbackConstantsCompat
import androidx.core.view.ViewCompat
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Scan
import java.io.File
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.first

/**
 * Puts the pages of a scan in another order, and deletes pages.
 * [onMovePage] gets the page's new index from 0, and changes the order of [scan] at once. [onDeletePage] runs after the user has confirmed.
 */
@Composable
fun ManagePagesScreen(
    scan: Scan,
    pageVersions: Map<File, Int>,
    isBusy: Boolean,
    onBack: () -> Unit,
    onMovePage: (File, Int) -> Unit,
    onDeletePage: (File) -> Unit,
    modifier: Modifier = Modifier,
    snackbarHostState: SnackbarHostState = remember { SnackbarHostState() },
) {
    val listState = rememberLazyListState()
    var drag by remember { mutableStateOf<PageDrag?>(null) }
    val pages = drag?.order(scan.pages) ?: scan.pages
    val haptics = LocalHapticFeedback.current
    val view = LocalView.current
    fun move(change: (PageDrag) -> PageDrag) {
        val before = drag ?: return
        val after = change(before)
        drag = after
        if (after.target != before.target) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
    }
    if (drag != null) {
        LaunchedEffect(listState) {
            listState.scrollWhileBeyondEdge(
                beyondEdge = { drag?.beyondEdge ?: 0f },
                onScrolled = { distance -> move { it.copy(scrolled = it.scrolled + distance) } },
            )
        }
    }
    var pathToDelete by rememberSaveable { mutableStateOf<String?>(null) }

    val scrollBehavior = TopAppBarDefaults.pinnedScrollBehavior()
    Scaffold(
        modifier = modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.library_manage_pages)) },
                navigationIcon = {
                    IconButton(onBack) {
                        Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.library_back))
                    }
                },
                scrollBehavior = scrollBehavior,
            )
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
    ) { bars ->
        // The list follows its first row when that row moves, unless it is told to stay together with the new order.
        DisposableEffect(drag?.target) {
            if (drag != null) {
                listState.requestScrollToItem(listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset)
            }
            onDispose {}
        }
        LazyColumn(
            // A drag that starts in the Back gesture area would go to the system.
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemGestures.only(WindowInsetsSides.Horizontal)),
            state = listState,
            contentPadding = bars,
        ) {
            itemsIndexed(pages, key = { _, page -> page.path }) { index, page ->
                val dragged = drag?.takeIf { it.page == page }
                PageRow(
                    page = page,
                    version = pageVersions[page] ?: 0,
                    number = index + 1,
                    isLast = index == pages.lastIndex,
                    isEnabled = !isBusy,
                    isDragged = dragged != null,
                    onMove = { to -> onMovePage(page, to) },
                    onDelete = { pathToDelete = page.path },
                    onDragStart = {
                        val row = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == page.path }
                        if (row != null) {
                            drag = PageDrag(
                                page,
                                start = scan.pages.indexOf(page),
                                lastIndex = scan.pages.lastIndex,
                                rowHeight = row.size.toFloat(),
                                startTop = row.offset.toFloat(),
                                window = listState.windowFor(row),
                            )
                            ViewCompat.performHapticFeedback(view, HapticFeedbackConstantsCompat.DRAG_START)
                        }
                    },
                    onDrag = { distance -> move { it.copy(carried = it.carried + distance) } },
                    onDragEnd = {
                        drag?.let { ended ->
                            drag = null
                            if (ended.target != ended.start) onMovePage(page, ended.target)
                        }
                    },
                    onDragCancel = { drag = null },
                    modifier = if (dragged != null) {
                        Modifier.zIndex(1f).graphicsLayer { translationY = drag?.let(listState::distanceToFinger) ?: 0f }
                    } else {
                        Modifier.animateItem()
                    },
                )
            }
        }
    }

    val pageToDelete = scan.pages.firstOrNull { it.path == pathToDelete }
    if (pageToDelete != null) {
        DeletePageDialog(
            pageNumber = scan.pages.indexOf(pageToDelete) + 1,
            isLastPage = scan.pages.size == 1,
            onDelete = { onDeletePage(pageToDelete) },
            onDismiss = { pathToDelete = null },
        )
    }
}

/** A row that a finger carries. Rows have one height, so the distance gives the place. */
private data class PageDrag(
    val page: File,
    val start: Int,
    val lastIndex: Int,
    val rowHeight: Float,
    /** Where the row was in the list's window when the finger took it. */
    val startTop: Float,
    /** The part of the list that no bar covers, and the row's first place. */
    val window: ClosedFloatingPointRange<Float>,
    /** How far the finger moved. */
    val carried: Float = 0f,
    /** How far the list moved under the finger. */
    val scrolled: Float = 0f,
) {
    private val wantedTop: Float get() = startTop + carried

    private val top: Float
        get() = wantedTop.coerceIn(window.start, maxOf(window.start, window.endInclusive - rowHeight))

    /** Positive below the window, negative above it, and zero when the finger holds the row inside. */
    val beyondEdge: Float get() = wantedTop - top

    private val distance: Float
        get() = (top - startTop + scrolled).coerceIn(-start * rowHeight, (lastIndex - start) * rowHeight)

    val target: Int get() = start + (distance / rowHeight).roundToInt()

    /** Where the row shows. The first and the last place hold it back. */
    val shownTop: Float get() = startTop + distance - scrolled

    fun order(pages: List<File>): List<File> =
        (pages - page).toMutableList().apply { add(target.coerceIn(0, size), page) }
}

/** A row that a bar covers in part may stay there. Otherwise it would change its place before the finger moves. */
private fun LazyListState.windowFor(row: LazyListItemInfo): ClosedFloatingPointRange<Float> {
    val start = layoutInfo.viewportStartOffset + layoutInfo.beforeContentPadding
    val end = layoutInfo.viewportEndOffset - layoutInfo.afterContentPadding
    return minOf(start, row.offset).toFloat()..maxOf(end, row.offset + row.size).toFloat()
}

/** How far the carried row is from the place that the list gives it now, which can be a frame behind the finger. */
private fun LazyListState.distanceToFinger(drag: PageDrag): Float {
    val row = layoutInfo.visibleItemsInfo.firstOrNull { it.key == drag.page.path } ?: return 0f
    return drag.shownTop - row.offset
}

/** Scrolls also while the finger rests, faster when it is further out. It waits at the end of the list. */
private suspend fun LazyListState.scrollWhileBeyondEdge(beyondEdge: () -> Float, onScrolled: (Float) -> Unit) {
    var endReachedAt = 0f
    while (true) {
        snapshotFlow(beyondEdge).first { it != 0f && it != endReachedAt }
        var lastFrame = withFrameNanos { it }
        do {
            val frame = withFrameNanos { it }
            val beyond = beyondEdge()
            val scrolled = scrollBy(beyond * EDGE_SCROLLS_PER_SECOND * (frame - lastFrame) / NANOS_PER_SECOND)
            lastFrame = frame
            endReachedAt = beyond
            onScrolled(scrolled)
        } while (scrolled != 0f)
    }
}

private const val EDGE_SCROLLS_PER_SECOND = 10f
private const val NANOS_PER_SECOND = 1_000_000_000f

@Composable
private fun PageRow(
    page: File,
    version: Int,
    number: Int,
    isLast: Boolean,
    isEnabled: Boolean,
    isDragged: Boolean,
    onMove: (Int) -> Unit,
    onDelete: () -> Unit,
    onDragStart: () -> Unit,
    onDrag: (Float) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = modifier,
        color = if (isDragged) colors.surfaceContainerHigh else colors.surface,
        shadowElevation = if (isDragged) 6.dp else 0.dp,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 80.dp).padding(start = SCREEN_MARGIN, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PageImage(
                page,
                version,
                contentDescription = null,
                Modifier.size(48.dp, 64.dp).clip(MaterialTheme.shapes.small).background(colors.surfaceContainer),
            )
            Text(
                stringResource(R.string.library_page, number),
                Modifier.weight(1f).padding(horizontal = SCREEN_MARGIN),
                style = MaterialTheme.typography.bodyLarge,
            )
            IconButton(onDelete, enabled = isEnabled) {
                Icon(painterResource(R.drawable.ic_delete), stringResource(R.string.library_delete_page, number))
            }
            DragHandle(number, isFirst = number == 1, isLast, isEnabled, onMove, onDragStart, onDrag, onDragEnd, onDragCancel)
        }
    }
}

@Composable
private fun DragHandle(
    number: Int,
    isFirst: Boolean,
    isLast: Boolean,
    isEnabled: Boolean,
    onMove: (Int) -> Unit,
    onDragStart: () -> Unit,
    onDrag: (Float) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = stringResource(R.string.library_move_page, number)
    val moveUp = stringResource(R.string.library_move_up)
    val moveDown = stringResource(R.string.library_move_down)
    val index = number - 1
    val start by rememberUpdatedState(onDragStart)
    val move by rememberUpdatedState(onDrag)
    val end by rememberUpdatedState(onDragEnd)
    val cancel by rememberUpdatedState(onDragCancel)
    Box(
        modifier
            .size(48.dp)
            .semantics {
                contentDescription = label
                if (isEnabled) {
                    customActions = listOfNotNull(
                        CustomAccessibilityAction(moveUp) { onMove(index - 1); true }.takeUnless { isFirst },
                        CustomAccessibilityAction(moveDown) { onMove(index + 1); true }.takeUnless { isLast },
                    )
                }
            }
            .then(
                if (!isEnabled) Modifier
                else Modifier.pointerInput(Unit) {
                    detectDragGestures(
                        onDragStart = { start() },
                        onDragEnd = { end() },
                        onDragCancel = { cancel() },
                        onDrag = { change, distance ->
                            change.consume()
                            move(distance.y)
                        },
                    )
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painterResource(R.drawable.ic_drag_indicator),
            contentDescription = null,
            tint = if (isEnabled) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.outlineVariant,
        )
    }
}
