package com.juan23.freedocscanner

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.juan23.freedocscanner.capture.openAppSettings
import com.juan23.freedocscanner.platform.ChosenPdf
import com.juan23.freedocscanner.scan.LibraryProblem
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.ScanLibrary
import com.juan23.freedocscanner.scan.exportName
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class Exports(
    /** Asks where to put the file first. */
    val savePdf: (Scan, List<File>) -> Unit,
    val saveJpegs: (Scan, List<File>) -> Unit,
    private val savePdfAgain: () -> Unit,
) {
    /** Null when [problem] is not about an export. */
    fun retry(problem: LibraryProblem, state: LibraryState): (() -> Unit)? = when (problem) {
        is LibraryProblem.PdfNotSaved -> savePdfAgain
        is LibraryProblem.JpegsNotSaved ->
            state.scans.find { it.pages.containsAll(problem.remaining) }?.let { scan -> { saveJpegs(scan, problem.remaining) } }
        else -> null
    }
}

/** Keep it on the screen all the time, because an answer can come after the system has stopped the app. */
@Composable
fun rememberExports(library: ScanLibrary): Exports {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var askedScan by rememberSaveable { mutableStateOf("") }
    var askedPaths by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var isGalleryRefused by rememberSaveable { mutableStateOf(false) }

    val placeQuestion = rememberLauncherForActivityResult(CreateDocument("application/pdf")) { place ->
        if (place != null) library.savePdf(askedPaths.map(::File), ChosenPdf(context.contentResolver, place, context.exportsFolder))
    }
    val galleryQuestion = rememberLauncherForActivityResult(RequestPermission()) { isGranted ->
        if (!isGranted) {
            isGalleryRefused = true
            return@rememberLauncherForActivityResult
        }
        val pages = askedPaths.map(::File)
        scope.launch {
            val scan = library.state.first { it.scan(askedScan) != null || !it.isLoading }.scan(askedScan)
            if (scan != null) library.saveJpegs(scan, pages)
        }
    }
    val remember = { scan: Scan, pages: List<File> ->
        askedScan = scan.id
        askedPaths = pages.map(File::getPath)
    }
    if (isGalleryRefused) {
        GalleryRefusedDialog(
            onOpenSettings = {
                isGalleryRefused = false
                openAppSettings(context)
            },
            onDismiss = { isGalleryRefused = false },
        )
    }
    return Exports(
        savePdf = { scan, pages ->
            remember(scan, pages)
            placeQuestion.launch("${scan.exportName}.pdf")
        },
        saveJpegs = { scan, pages ->
            val needsAnswer = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
                context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
            if (needsAnswer) {
                remember(scan, pages)
                galleryQuestion.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            } else {
                library.saveJpegs(scan, pages)
            }
        },
        savePdfAgain = {
            library.state.value.scan(askedScan)?.let { placeQuestion.launch("${it.exportName}.pdf") }
        },
    )
}

@Composable
private fun GalleryRefusedDialog(onOpenSettings: () -> Unit, onDismiss: () -> Unit) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text(stringResource(R.string.gallery_refused)) },
    confirmButton = { TextButton(onOpenSettings) { Text(stringResource(R.string.camera_open_settings)) } },
    dismissButton = { TextButton(onDismiss) { Text(stringResource(R.string.library_cancel)) } },
)
