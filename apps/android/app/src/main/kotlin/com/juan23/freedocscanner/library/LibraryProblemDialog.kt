package com.juan23.freedocscanner.library

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.LibraryProblem
import com.juan23.freedocscanner.scan.UnfinishedScan

/**
 * Says what failed. [onRetry] is null when the action cannot run again.
 * [unfinished], [onResume] and [onDiscard] give the way out of [LibraryProblem.UnfinishedScanFirst].
 * [onDismiss] runs before every other callback.
 */
@Composable
fun LibraryProblemDialog(
    problem: LibraryProblem,
    unfinished: UnfinishedScan?,
    isStorageFull: Boolean,
    onRetry: (() -> Unit)?,
    onResume: () -> Unit,
    onDiscard: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val blocking = unfinished.takeIf { problem == LibraryProblem.UnfinishedScanFirst }
    var isAskingToDiscard by rememberSaveable { mutableStateOf(false) }
    if (blocking != null && isAskingToDiscard) {
        DiscardUnfinishedDialog(
            unfinished = blocking,
            onDiscard = { onDismiss(); onDiscard() },
            onDismiss = { isAskingToDiscard = false },
            modifier = modifier,
        )
        return
    }
    val detail = listOfNotNull(
        problemDetail(problem, unfinished),
        if (isStorageFull) stringResource(R.string.phone_full) else null,
    ).joinToString("\n")
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = modifier,
        title = { Text(problemTitle(problem)) },
        text = if (detail.isEmpty()) null else ({ Text(detail, Modifier.verticalScroll(rememberScrollState())) }),
        confirmButton = {
            when {
                blocking is UnfinishedScan.Ready ->
                    TextButton({ onDismiss(); onResume() }) { Text(stringResource(R.string.library_resume)) }
                blocking != null -> Unit
                onRetry != null ->
                    TextButton({ onDismiss(); onRetry() }) { Text(stringResource(R.string.library_retry)) }
                else -> TextButton(onDismiss) { Text(stringResource(R.string.library_ok)) }
            }
        },
        dismissButton = {
            if (blocking != null || onRetry != null) {
                TextButton(onDismiss) { Text(stringResource(R.string.library_cancel)) }
            }
            if (blocking != null) {
                TextButton({ isAskingToDiscard = true }) { Text(stringResource(R.string.library_discard)) }
            }
        },
    )
}
