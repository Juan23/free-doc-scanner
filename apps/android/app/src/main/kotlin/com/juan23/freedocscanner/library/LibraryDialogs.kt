package com.juan23.freedocscanner.library

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.UnfinishedScan

/** Asks before the unfinished scan is discarded, because a discard has no undo. */
@Composable
fun DiscardUnfinishedDialog(
    unfinished: UnfinishedScan,
    onDiscard: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val keepsSavedPages = unfinished is UnfinishedScan.Ready && unfinished.draft.isSaving
    QuestionDialog(
        title = stringResource(R.string.library_discard_question),
        detail = if (keepsSavedPages) stringResource(R.string.library_discard_keeps_saved_pages) else null,
        action = stringResource(R.string.library_discard),
        onAction = onDiscard,
        onDismiss = onDismiss,
        modifier = modifier,
    )
}

@Composable
fun DeleteScanDialog(onDelete: () -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) = QuestionDialog(
    title = stringResource(R.string.library_delete_scan_question),
    detail = stringResource(R.string.library_delete_keeps_saved_files),
    action = stringResource(R.string.library_delete),
    onAction = onDelete,
    onDismiss = onDismiss,
    modifier = modifier,
)

/** [pageNumber] is the page's place in the scan, from 1. The last page takes its scan with it. */
@Composable
fun DeletePageDialog(
    pageNumber: Int,
    isLastPage: Boolean,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    QuestionDialog(
        title =
            if (isLastPage) stringResource(R.string.library_delete_last_page_question)
            else stringResource(R.string.library_delete_page_question, pageNumber),
        detail = stringResource(
            if (isLastPage) R.string.library_delete_last_page_detail else R.string.library_delete_keeps_saved_files,
        ),
        action = stringResource(R.string.library_delete),
        onAction = onDelete,
        onDismiss = onDismiss,
        modifier = modifier,
    )
}

@Composable
private fun QuestionDialog(
    title: String,
    detail: String?,
    action: String,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) = AlertDialog(
    onDismissRequest = onDismiss,
    modifier = modifier,
    title = { Text(title) },
    text = detail?.let { { Text(it) } },
    confirmButton = { TextButton({ onDismiss(); onAction() }) { Text(action) } },
    dismissButton = { TextButton(onDismiss) { Text(stringResource(R.string.library_cancel)) } },
)
