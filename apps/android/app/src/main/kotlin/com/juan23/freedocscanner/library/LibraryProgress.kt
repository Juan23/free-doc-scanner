package com.juan23.freedocscanner.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.LibraryActivity
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Notice
import com.juan23.freedocscanner.shownAfterDelay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

/** Covers the screen once [activity] has lasted a second. Shorter work shows nothing. */
@Composable
fun LibraryProgress(activity: LibraryActivity?, modifier: Modifier = Modifier) {
    val shown = shownAfterDelay(activity) ?: return
    // The work cannot be cancelled, so Back and a tap outside leave the progress open.
    Dialog(onDismissRequest = {}, DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false)) {
        Surface(
            modifier = modifier,
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
        ) {
            Column(
                Modifier.padding(24.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(activityTitle(shown), style = MaterialTheme.typography.titleMedium)
                val pages = pagesOf(shown)
                if (pages == null || pages.total == 1) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                } else {
                    LinearProgressIndicator({ (pages.page - 1f) / pages.total }, Modifier.fillMaxWidth())
                }
                if (pages != null) {
                    Text(
                        stringResource(R.string.library_page_of, pages.page, pages.total),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

private data class PageCount(val page: Int, val total: Int)

private fun pagesOf(activity: LibraryActivity): PageCount? = when (activity) {
    LibraryActivity.Working -> null
    is LibraryActivity.Filtering -> PageCount(activity.page, activity.total)
    is LibraryActivity.WritingPdf -> PageCount(activity.page, activity.total)
    is LibraryActivity.SavingJpeg -> PageCount(activity.page, activity.total)
}

@Composable
@ReadOnlyComposable
private fun activityTitle(activity: LibraryActivity): String = stringResource(
    when (activity) {
        LibraryActivity.Working -> R.string.library_working
        is LibraryActivity.Filtering -> R.string.library_filtering
        is LibraryActivity.WritingPdf -> R.string.library_writing_pdf
        is LibraryActivity.SavingJpeg -> R.string.library_saving_jpeg
    },
)

/** Only what happens while this is on the screen vibrates, so a turn of the phone repeats nothing. */
@Composable
fun LibraryHaptics(state: LibraryState) {
    val haptics = LocalHapticFeedback.current
    val current by rememberUpdatedState(state)
    LaunchedEffect(haptics) {
        launch {
            snapshotFlow { current.problem }.drop(1).filterNotNull().collect {
                haptics.performHapticFeedback(HapticFeedbackType.Reject)
            }
        }
        snapshotFlow { current.notice }.drop(1).filter { it is Notice.PdfSaved || it is Notice.JpegsSaved }.collect {
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        }
    }
}

/** Shows [notice] in the snackbar of [hostState], then calls [onShown]. */
@Composable
fun NoticeSnackbar(notice: Notice?, hostState: SnackbarHostState, onShown: () -> Unit) {
    val text = notice?.let { noticeText(it) } ?: return
    val currentOnShown by rememberUpdatedState(onShown)
    LaunchedEffect(notice) {
        hostState.showSnackbar(text)
        currentOnShown()
    }
}
