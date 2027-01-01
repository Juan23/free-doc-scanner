package com.juan23.freedocscanner.capture

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaActionSound
import android.util.Size
import android.view.Display
import androidx.camera.compose.CameraXViewfinder
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageCapture
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.core.takePicture
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.asFlow
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.juan23.freedocscanner.scan.PhotoLostToTurn
import java.io.File
import java.io.IOException
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext

/** The phone's camera, as far as the capture screens need it. The shutter is always the user's. */
interface Camera {
    val hasTorch: StateFlow<Boolean>

    var isShutterSoundOn: Boolean

    /** Writes a new JPEG with its orientation in the cache folder. The file then belongs to the caller. */
    suspend fun takePhoto(): File

    fun setTorch(on: Boolean)
}

/** [isTurning] tells whether the screen is made again, which closes the camera and stops its photo. */
internal suspend fun Camera.takePhoto(isTurning: () -> Boolean): File = try {
    takePhoto()
} catch (error: CancellationException) {
    throw error
} catch (error: Exception) {
    throw if (isTurning()) PhotoLostToTurn(error) else error
}

internal const val CACHED_PHOTO_PREFIX = "photo"

/** The [sizes] whose bitmap Android draws: it stops the app at 100 MB. The smallest when all are larger. */
internal fun drawableSizes(sizes: List<Size>): List<Size> =
    sizes.filter { it.pixels <= MAX_PIXELS }.ifEmpty { listOf(sizes.minBy { it.pixels }) }

private val Size.pixels: Long get() = width.toLong() * height

private const val MAX_PIXELS = 20_000_000L

/** CameraX keeps trying without an error while another app has the camera. True in the flow means open. */
internal suspend fun Flow<Boolean>.failWhenClosedTooLong() = distinctUntilChanged().collectLatest { isOpen ->
    if (!isOpen) {
        delay(OPENING_TIME)
        throw IOException("The camera did not open")
    }
}

private val OPENING_TIME = 5.seconds

/** The back camera through CameraX. Call it on the main thread. */
class PhoneCamera(context: Context) : Camera, AutoCloseable {
    private val context = context.applicationContext
    private val preview = Preview.Builder().build()
    private val capture = ImageCapture.Builder()
        .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
        .setJpegQuality(FULL_QUALITY)
        .setResolutionSelector(
            ResolutionSelector.Builder()
                .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
                .setResolutionFilter { sizes, _ -> drawableSizes(sizes) }
                .build(),
        )
        .build()
    private val shutterSound = lazy { MediaActionSound() }
    private var open: androidx.camera.core.Camera? = null
    private var isTorchOn = false

    private val mutableSurfaceRequest = MutableStateFlow<SurfaceRequest?>(null)
    internal val surfaceRequest: StateFlow<SurfaceRequest?> = mutableSurfaceRequest.asStateFlow()

    private val mutableHasTorch = MutableStateFlow(false)
    override val hasTorch: StateFlow<Boolean> = mutableHasTorch.asStateFlow()

    override var isShutterSoundOn = false

    /** Keeps the camera open while [owner] is started, until the caller is cancelled. Throws when no camera opens. */
    suspend fun stayOpen(owner: LifecycleOwner): Nothing {
        val provider = ProcessCameraProvider.awaitInstance(context)
        preview.setSurfaceProvider { mutableSurfaceRequest.value = it }
        try {
            val camera = provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, capture)
            open = camera
            mutableHasTorch.value = camera.cameraInfo.hasFlashUnit()
            camera.cameraControl.enableTorch(isTorchOn)
            owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                camera.cameraInfo.cameraState.asFlow().map { it.type == CameraState.Type.OPEN }.failWhenClosedTooLong()
            }
            awaitCancellation()
        } finally {
            open = null
            mutableSurfaceRequest.value = null
            provider.unbind(preview, capture)
        }
    }

    override suspend fun takePhoto(): File {
        checkNotNull(open) { "The camera is not open" }
        capture.targetRotation = displayRotation()
        val file = withContext(Dispatchers.IO) { File.createTempFile(CACHED_PHOTO_PREFIX, ".jpg", context.cacheDir) }
        try {
            capture.takePicture(
                ImageCapture.OutputFileOptions.Builder(file).build(),
                onCaptureStarted = { if (isShutterSoundOn) shutterSound.value.play(MediaActionSound.SHUTTER_CLICK) },
            )
        } catch (error: Exception) {
            file.delete()
            throw error
        }
        return file
    }

    override fun setTorch(on: Boolean) {
        isTorchOn = on
        open?.cameraControl?.enableTorch(on)
    }

    override fun close() {
        if (shutterSound.isInitialized()) shutterSound.value.release()
    }

    /** The photo is upright as the user holds the phone, because the screen turns with it. */
    private fun displayRotation(): Int =
        context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).rotation

    private companion object {
        const val FULL_QUALITY = 100
    }
}

/**
 * The live picture of [camera], whole and not cropped. A tap focuses where the hardware can.
 * [onReadyChange] tells when the picture starts and stops to move.
 */
@Composable
fun PhoneCameraViewfinder(
    camera: PhoneCamera,
    onReadyChange: (Boolean) -> Unit,
    onNotOpened: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val owner = LocalLifecycleOwner.current
    val currentOnNotOpened by rememberUpdatedState(onNotOpened)
    val currentOnReadyChange by rememberUpdatedState(onReadyChange)
    LaunchedEffect(camera, owner) {
        try {
            camera.stayOpen(owner)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            currentOnNotOpened()
        }
    }
    val request by camera.surfaceRequest.collectAsStateWithLifecycle()
    DisposableEffect(request) { onDispose { currentOnReadyChange(false) } }
    request?.let {
        CameraXViewfinder(
            it,
            modifier,
            contentScale = ContentScale.Fit,
            onStreamStateChanged = { state -> onReadyChange(state == Preview.STREAM_STATE_STREAMING) },
            isTapToFocusEnabled = true,
        )
    }
}
