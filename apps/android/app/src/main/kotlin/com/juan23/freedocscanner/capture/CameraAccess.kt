package com.juan23.freedocscanner.capture

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect

enum class CameraAccess { ASKING, GRANTED, REFUSED }

/** Asks for the camera when the screen opens, and looks again when the user comes back from Settings. */
@Composable
fun rememberCameraAccess(): CameraAccess {
    val context = LocalContext.current
    var isGranted by remember { mutableStateOf(context.hasCamera()) }
    var isAnswered by rememberSaveable { mutableStateOf(false) }
    var isAsked by rememberSaveable { mutableStateOf(false) }
    val question = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        val answer = answers[Manifest.permission.CAMERA]
        isGranted = answer == true
        isAnswered = true
        // Only a refusal ends the questions: Home closes one without an answer, and a permission can be for one time.
        isAsked = answer == false
    }
    LifecycleResumeEffect(Unit) {
        isGranted = context.hasCamera()
        if (isGranted || isAsked) {
            // The answer itself is lost when the system stops the app while it asks.
            isAnswered = true
        } else {
            isAsked = true
            isAnswered = false
            question.launch(arrayOf(Manifest.permission.CAMERA))
        }
        onPauseOrDispose {}
    }
    return when {
        isGranted -> CameraAccess.GRANTED
        isAnswered -> CameraAccess.REFUSED
        else -> CameraAccess.ASKING
    }
}

fun openAppSettings(context: Context) {
    val settings = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
    context.startActivity(settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

private fun Context.hasCamera() = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
