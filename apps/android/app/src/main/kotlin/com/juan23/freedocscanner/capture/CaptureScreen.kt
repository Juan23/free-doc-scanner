package com.juan23.freedocscanner.capture

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import com.juan23.freedocscanner.scan.CaptureActivity
import com.juan23.freedocscanner.scan.CaptureState
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Review

/**
 * The camera, or corner review while [CaptureState.review] has a photo, with the progress, problems and haptics
 * of both. [reviewPicture] is the photo under review.
 */
@Composable
fun CaptureScreen(
    state: CaptureState<*>,
    reviewPicture: ImageBitmap?,
    access: CameraAccess,
    isCameraReady: Boolean,
    hasTorch: Boolean,
    isTorchOn: Boolean,
    isSoundOn: Boolean,
    onTakePhoto: () -> Unit,
    onTorchChange: (Boolean) -> Unit,
    onSoundChange: (Boolean) -> Unit,
    onReviewPage: (index: Int) -> Unit,
    onMoveCorner: (index: Int, to: Point) -> Unit,
    onRetake: () -> Unit,
    onNextPage: () -> Unit,
    onFinish: () -> Unit,
    onBack: () -> Unit,
    onClose: () -> Unit,
    onOpenSettings: () -> Unit,
    onDismissProblem: () -> Unit,
    modifier: Modifier = Modifier,
    viewfinder: @Composable (Modifier) -> Unit,
) {
    val review: Review<*>? = state.review
    Box(modifier) {
        if (review != null && reviewPicture != null) {
            CornerReviewScreen(review, reviewPicture, state.isBusy, onMoveCorner, onRetake, onNextPage, onFinish, onBack)
        } else if (state.activity == CaptureActivity.ResumingReview) {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {}
        } else {
            CameraScreen(
                state,
                access,
                isCameraReady,
                hasTorch,
                isTorchOn,
                isSoundOn,
                onTakePhoto,
                onTorchChange,
                onSoundChange,
                onReviewPage,
                onFinish,
                onClose,
                onOpenSettings,
                viewfinder = viewfinder,
            )
        }
        CaptureProgress(state.activity, hasProblem = state.problem != null)
    }
    state.problem?.let { CaptureProblemDialog(it, state.isStorageFull, onDismissProblem, onRetry = onFinish, onClose = onClose) }
    CaptureHaptics(state)
}
