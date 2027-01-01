package com.juan23.freedocscanner

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.juan23.freedocscanner.capture.PhoneCapture
import com.juan23.freedocscanner.library.LibraryProblemDialog
import com.juan23.freedocscanner.library.LibraryProgress
import com.juan23.freedocscanner.library.NoticeSnackbar
import com.juan23.freedocscanner.library.ScansScreen
import com.juan23.freedocscanner.theme.PhotoTheme

@Composable
fun ScannerApp(model: AppModel, modifier: Modifier = Modifier) {
    val library = model.library
    val state by library.state.collectAsStateWithLifecycle()
    val capture by model.capture.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    capture?.let { flow ->
        PhotoTheme { PhoneCapture(flow, modifier) }
        return
    }
    ScansScreen(
        state = state,
        onStartScan = { library.startCapture() },
        onOpenScan = {},
        onResume = library::resume,
        onDiscard = library::discardUnfinished,
        onReload = library::load,
        modifier = modifier,
        snackbarHostState = snackbar,
    )
    LibraryProgress(state.activity)
    NoticeSnackbar(state.notice, snackbar, library::dismissNotice)
    state.problem?.let { problem ->
        LibraryProblemDialog(
            problem, state.unfinished, onRetry = null, library::resume, library::discardUnfinished, library::dismissProblem,
        )
    }
}
