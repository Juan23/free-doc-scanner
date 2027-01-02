package com.juan23.freedocscanner.capture

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.CaptureActivity
import com.juan23.freedocscanner.scan.CaptureEnd
import com.juan23.freedocscanner.scan.CaptureProblem
import com.juan23.freedocscanner.scan.CaptureState
import com.juan23.freedocscanner.shownAfterDelay

/**
 * Covers the screen with what the capture does, after one second of it. The cover stays under the message of a problem,
 * because the camera is bright until that message opens.
 */
@Composable
fun CaptureProgress(activity: CaptureActivity?, hasProblem: Boolean, modifier: Modifier = Modifier) {
    val shown = shownAfterDelay(activity)
    var wasCovered by rememberSaveable { mutableStateOf(false) }
    SideEffect { wasCovered = shown != null || (wasCovered && hasProblem) }
    if (shown == null && !(wasCovered && hasProblem)) return
    val scrim = MaterialTheme.colorScheme.scrim.copy(alpha = SCRIM_ALPHA)
    Box(
        modifier.fillMaxSize().background(scrim).pointerInput(Unit) { detectTapGestures {} },
        Alignment.Center,
    ) {
        if (shown != null) ProgressCard(shown)
    }
}

@Composable
private fun ProgressCard(activity: CaptureActivity) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(
            Modifier.widthIn(max = 280.dp).padding(24.dp).semantics(mergeDescendants = true) {
                liveRegion = LiveRegionMode.Polite
            },
            Arrangement.spacedBy(16.dp),
        ) {
            Text(progressText(activity), style = MaterialTheme.typography.bodyLarge)
            if (activity is CaptureActivity.SavingPage) {
                LinearProgressIndicator({ activity.page.toFloat() / activity.total }, Modifier.fillMaxWidth())
            } else {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
@ReadOnlyComposable
private fun progressText(activity: CaptureActivity): String = when (activity) {
    CaptureActivity.TakingPhoto -> stringResource(R.string.capture_taking_photo)
    CaptureActivity.FindingCorners -> stringResource(R.string.capture_finding_corners)
    CaptureActivity.OpeningPage, CaptureActivity.ResumingReview -> stringResource(R.string.capture_opening_page)
    CaptureActivity.PreparingPages -> stringResource(R.string.capture_preparing_pages)
    CaptureActivity.Closing -> stringResource(R.string.capture_closing)
    is CaptureActivity.SavingPage -> stringResource(R.string.page_of_pages, activity.page, activity.total)
}

/**
 * Says what failed. [onRetry] saves again, and [onClose] leaves the camera with the pages kept as the unfinished scan.
 */
@Composable
fun CaptureProblemDialog(
    problem: CaptureProblem,
    isStorageFull: Boolean,
    onDismiss: () -> Unit,
    onRetry: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val separator = stringResource(R.string.page_list_separator)
    val title: String
    var help: String? = null
    var action: Pair<Int, () -> Unit>? = null
    var refusal: Pair<Int, () -> Unit> = R.string.problem_cancel to onDismiss
    when (problem) {
        CaptureProblem.CameraNotOpened, CaptureProblem.CameraNotAnswering -> {
            title = stringResource(
                if (problem == CaptureProblem.CameraNotOpened) R.string.problem_camera_not_opened
                else R.string.problem_camera_not_answering,
            )
            action = R.string.problem_retry to onDismiss
            refusal = R.string.camera_close to onClose
        }
        CaptureProblem.PhotoNotTaken -> title = stringResource(R.string.problem_photo_not_taken)
        CaptureProblem.PageNotOpened -> title = stringResource(R.string.problem_page_not_opened)
        CaptureProblem.PageNotKept -> title = stringResource(R.string.problem_page_not_kept)
        CaptureProblem.ScanNotSaved -> {
            title = stringResource(R.string.problem_scan_not_saved)
            action = R.string.problem_retry to onRetry
        }
        is CaptureProblem.PagesNotPrepared -> {
            title = pagesText(R.plurals.problem_pages_not_prepared, problem.pages, separator)
            help = stringResource(R.string.problem_pages_not_prepared_help)
            action = R.string.problem_retry to onRetry
        }
        is CaptureProblem.PagesNotSaved -> {
            title = stringResource(R.string.problem_scan_not_saved)
            help = listOf(R.plurals.problem_pages_unsaved to problem.unsaved, R.plurals.problem_pages_unfiltered to problem.unfiltered)
                .filter { it.second.isNotEmpty() }
                .map { pagesText(it.first, it.second, separator) }
                .joinToString("\n")
            action = R.string.problem_retry to onRetry
        }
        CaptureProblem.TargetDeleted -> {
            title = stringResource(R.string.problem_target_deleted)
            help = stringResource(R.string.problem_target_deleted_help)
            action = R.string.camera_close to onClose
        }
    }
    if (isStorageFull) help = listOfNotNull(help, stringResource(R.string.phone_full)).joinToString("\n")
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            val (label, act) = action ?: (R.string.problem_ok to onDismiss)
            TextButton(act) { Text(stringResource(label)) }
        },
        modifier = modifier,
        dismissButton = if (action == null) null else ({ TextButton(refusal.second) { Text(stringResource(refusal.first)) } }),
        title = { Text(title) },
        text = help?.let { { Text(it) } },
    )
}

@Composable
@ReadOnlyComposable
private fun pagesText(plural: Int, pages: List<Int>, separator: String): String =
    pluralStringResource(plural, pages.size, pages.size, pages.joinToString(separator))

/** The haptics of a capture: a problem rejects, a saved scan confirms. */
@Composable
fun CaptureHaptics(state: CaptureState<*>) {
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(state.problem) {
        if (state.problem != null) haptics.performHapticFeedback(HapticFeedbackType.Reject)
    }
    LaunchedEffect(state.end) {
        if (state.end is CaptureEnd.Saved) haptics.performHapticFeedback(HapticFeedbackType.Confirm)
    }
}

private const val SCRIM_ALPHA = 0.6f
