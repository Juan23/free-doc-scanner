package com.juan23.freedocscanner.capture

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.juan23.freedocscanner.engine.AndroidPhoto
import com.juan23.freedocscanner.scan.CaptureFlow
import java.io.File

/** The capture screens on the phone's own camera. */
@Composable
fun PhoneCapture(
    flow: CaptureFlow<AndroidPhoto>,
    isSoundOn: Boolean,
    onSoundChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val state by flow.state.collectAsStateWithLifecycle()
    val camera = remember { PhoneCamera(context) }
    DisposableEffect(camera) { onDispose(camera::close) }
    val hasTorch by camera.hasTorch.collectAsStateWithLifecycle()
    var isCameraReady by remember { mutableStateOf(false) }
    var isTorchOn by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(camera, isTorchOn) { camera.setTorch(isTorchOn) }
    LaunchedEffect(camera, isSoundOn) { camera.isShutterSoundOn = isSoundOn }
    val activity = LocalActivity.current
    val takePhoto: suspend () -> File = remember(camera, activity) {
        { camera.takePhoto(isTurning = { activity?.isChangingConfigurations == true }) }
    }
    if (isCameraReady) {
        DisposableEffect(takePhoto) {
            flow.cameraOpened(takePhoto)
            onDispose(flow::cameraClosed)
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (activity?.isChangingConfigurations != true) flow.appLeft() }
    val picture = remember(state.review?.photo) { state.review?.photo?.picture?.asImageBitmap() }
    val leaveOrGoBack = { if (!flow.back()) flow.leave() }
    BackHandler(onBack = leaveOrGoBack)
    CaptureScreen(
        state = state,
        reviewPicture = picture,
        access = rememberCameraAccess(),
        isCameraReady = isCameraReady,
        hasTorch = hasTorch,
        isTorchOn = isTorchOn,
        isSoundOn = isSoundOn,
        onTakePhoto = { flow.takePhoto(takePhoto) },
        onTorchChange = { isTorchOn = it },
        onSoundChange = onSoundChange,
        onReviewPage = flow::reviewPage,
        onMoveCorner = flow::moveCorner,
        onRetake = flow::retake,
        onNextPage = flow::nextPage,
        onFinish = flow::finish,
        onBack = leaveOrGoBack,
        onClose = flow::leave,
        onOpenSettings = { openAppSettings(context) },
        onDismissProblem = flow::dismissProblem,
        modifier = modifier,
        viewfinder = { space ->
            // Taken away while the problem shows, so that Retry opens the camera again.
            if (state.problem?.needsNewCamera != true) {
                PhoneCameraViewfinder(camera, onReadyChange = { isCameraReady = it }, onNotOpened = flow::cameraNotOpened, space)
            }
        },
    )
}
