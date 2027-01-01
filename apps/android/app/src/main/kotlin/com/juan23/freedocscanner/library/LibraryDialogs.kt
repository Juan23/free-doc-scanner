package com.juan23.freedocscanner.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLengthTrim
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AlertDialogDefaults
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.UnfinishedScan
import com.juan23.freedocscanner.theme.isTurnedPhone
import kotlinx.coroutines.flow.first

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

/** A blank name brings the scan's date back. On a turned phone the buttons are beside the field, above the keyboard. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RenameDialog(name: String, onRename: (String) -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val state = rememberTextFieldState(name, TextRange(0, name.length))
    val focus = remember { FocusRequester() }
    val isTurned = isTurnedPhone()
    val onSave = { onDismiss(); onRename(state.text.toString()) }
    val field: @Composable (Modifier) -> Unit = { space ->
        OutlinedTextField(
            state = state,
            modifier = space.focusRequester(focus),
            label = { Text(stringResource(R.string.library_name)) },
            inputTransformation = InputTransformation.maxLengthTrim(Scan.MAX_NAME_LENGTH),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            onKeyboardAction = { onSave() },
            lineLimits = TextFieldLineLimits.SingleLine,
        )
        val window = LocalWindowInfo.current
        // Android opens the keyboard only for a window that has the focus.
        LaunchedEffect(window) {
            snapshotFlow { window.isWindowFocused }.first { it }
            focus.requestFocus()
        }
    }
    val save: @Composable () -> Unit = { TextButton(onSave) { Text(stringResource(R.string.library_save)) } }
    val cancel: @Composable () -> Unit = { TextButton(onDismiss) { Text(stringResource(R.string.library_cancel)) } }
    // The dialog fills the window, because only then does it learn how much of it the keyboard covers.
    val aboveKeyboard = modifier.fillMaxHeight().safeDrawingPadding().padding(horizontal = 24.dp).wrapContentHeight()
    val window = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    if (isTurned) {
        BasicAlertDialog(onDismiss, aboveKeyboard, window) {
            Surface(shape = AlertDialogDefaults.shape, color = AlertDialogDefaults.containerColor) {
                Row(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    field(Modifier.weight(1f))
                    cancel()
                    save()
                }
            }
        }
    } else {
        AlertDialog(
            onDismissRequest = onDismiss,
            confirmButton = save,
            modifier = aboveKeyboard,
            dismissButton = cancel,
            title = { Text(stringResource(R.string.library_rename)) },
            text = { field(Modifier) },
            properties = window,
        )
    }
}
