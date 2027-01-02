package com.juan23.freedocscanner.capture

import android.content.pm.ActivityInfo
import androidx.activity.compose.LocalActivity
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilledTonalIconToggleButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.PageImage
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.CaptureActivity
import com.juan23.freedocscanner.scan.CaptureState
import com.juan23.freedocscanner.scan.CapturedPage
import com.juan23.freedocscanner.shownAfterDelay

/** A turn makes the activity again, which closes the camera and loses the photo that it takes. */
@Composable
private fun ScreenStaysTurned() {
    val activity = LocalActivity.current ?: return
    DisposableEffect(activity) {
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LOCKED
        onDispose { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    }
}

/**
 * The camera with our shutter. [viewfinder] draws the live picture, and only while [access] is granted and
 * saving has not started.
 * [isCameraReady] is true while that picture moves.
 */
@Composable
fun CameraScreen(
    state: CaptureState<*>,
    access: CameraAccess,
    isCameraReady: Boolean,
    hasTorch: Boolean,
    isTorchOn: Boolean,
    isSoundOn: Boolean,
    onTakePhoto: () -> Unit,
    onTorchChange: (Boolean) -> Unit,
    onSoundChange: (Boolean) -> Unit,
    onReviewPage: (index: Int) -> Unit,
    onFinish: () -> Unit,
    onClose: () -> Unit,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier,
    viewfinder: @Composable (Modifier) -> Unit,
) {
    var isChoosingPage by rememberSaveable { mutableStateOf(false) }
    val canUseCamera = access == CameraAccess.GRANTED && !state.isSaving
    if (state.activity == CaptureActivity.TakingPhoto) ScreenStaysTurned()
    Surface(modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceContainerLowest) {
        BoxWithConstraints {
            val isWide = maxWidth > maxHeight
            val picture: @Composable (Modifier) -> Unit = { space ->
                Box(space) {
                    if (canUseCamera) viewfinder(Modifier.fillMaxSize())
                    val isOpening = canUseCamera && !isCameraReady && !state.isBusy && state.problem == null
                    if (shownAfterDelay(Unit.takeIf { isOpening }) != null) CameraOpening(Modifier.align(Alignment.Center))
                    if (state.isSaving) {
                        CameraMessage(R.string.camera_saving_started, Modifier.align(Alignment.Center))
                    } else if (access == CameraAccess.REFUSED) {
                        CameraMessage(R.string.camera_refused, Modifier.align(Alignment.Center)) {
                            FilledTonalButton(onOpenSettings) { Text(stringResource(R.string.camera_open_settings)) }
                        }
                    }
                    TopControls(
                        retaking = state.retaking,
                        isTorchOn = isTorchOn,
                        isSoundOn = isSoundOn,
                        hasTorch = hasTorch && canUseCamera,
                        onTorchChange = onTorchChange,
                        onSoundChange = onSoundChange,
                        onClose = onClose,
                        modifier = Modifier.align(Alignment.TopCenter),
                    )
                }
            }
            val controls: @Composable () -> Unit = {
                ShootingControls(
                    state = state,
                    isWide = isWide,
                    canUseCamera = canUseCamera && isCameraReady,
                    onTakePhoto = onTakePhoto,
                    onReviewPages = { if (state.pages.size == 1) onReviewPage(0) else isChoosingPage = true },
                    onFinish = onFinish,
                )
            }
            if (isWide) {
                Row {
                    picture(Modifier.weight(1f).fillMaxHeight())
                    controls()
                }
            } else {
                Column {
                    picture(Modifier.weight(1f).fillMaxWidth())
                    controls()
                }
            }
        }
    }
    if (isChoosingPage) {
        PageChooser(
            pages = state.pages,
            onChoose = { index ->
                isChoosingPage = false
                onReviewPage(index)
            },
            onDismiss = { isChoosingPage = false },
        )
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CameraOpening(modifier: Modifier = Modifier) {
    val label = stringResource(R.string.camera_opening)
    LoadingIndicator(modifier.semantics { contentDescription = label })
}

@Composable
private fun CameraMessage(@StringRes message: Int, modifier: Modifier = Modifier, action: @Composable () -> Unit = {}) {
    Column(modifier.padding(24.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
        Text(stringResource(message), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
        action()
    }
}

@Composable
private fun TopControls(
    retaking: Int?,
    isTorchOn: Boolean,
    isSoundOn: Boolean,
    hasTorch: Boolean,
    onTorchChange: (Boolean) -> Unit,
    onSoundChange: (Boolean) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Start)
    Column(modifier.fillMaxWidth().windowInsetsPadding(insets).padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            FilledTonalIconButton(onClose) {
                Icon(painterResource(R.drawable.ic_close), stringResource(R.string.camera_close))
            }
            Spacer(Modifier.weight(1f))
            FilledTonalIconToggleButton(isSoundOn, onSoundChange) {
                val icon = if (isSoundOn) R.drawable.ic_volume_up else R.drawable.ic_volume_off
                Icon(painterResource(icon), stringResource(R.string.camera_sound))
            }
            if (hasTorch) {
                FilledTonalIconToggleButton(isTorchOn, onTorchChange) {
                    val icon = if (isTorchOn) R.drawable.ic_flashlight_on else R.drawable.ic_flashlight_off
                    Icon(painterResource(icon), stringResource(R.string.camera_torch))
                }
            }
        }
        if (retaking != null) {
            Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.inverseSurface) {
                Text(
                    stringResource(R.string.camera_retaking, retaking),
                    Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        }
    }
}

@Composable
private fun ShootingControls(
    state: CaptureState<*>,
    isWide: Boolean,
    canUseCamera: Boolean,
    onTakePhoto: () -> Unit,
    onReviewPages: () -> Unit,
    onFinish: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHapticFeedback.current
    val canChange = !state.isBusy && !state.isSaving
    val pages: @Composable () -> Unit = {
        if (state.pages.isNotEmpty()) PagesButton(state.pages, enabled = canChange, onReviewPages)
    }
    val shutter: @Composable () -> Unit = {
        Shutter(
            enabled = canUseCamera && state.canTakePhoto,
            isWaiting = shownAfterDelay(Unit.takeIf { state.isCropping && !state.isBusy }) != null,
            onClick = {
                haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
                onTakePhoto()
            },
        )
    }
    val finish: @Composable () -> Unit = {
        TextButton(onFinish, enabled = !state.isBusy && state.pages.isNotEmpty()) { Text(stringResource(R.string.camera_finish)) }
    }
    if (isWide) {
        val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.End + WindowInsetsSides.Vertical)
        Column(
            modifier.fillMaxHeight().windowInsetsPadding(insets).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.weight(1f), Alignment.Center) { finish() }
            shutter()
            Box(Modifier.weight(1f), Alignment.Center) { pages() }
        }
    } else {
        val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)
        Row(
            modifier.fillMaxWidth().windowInsetsPadding(insets).padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f), Alignment.Center) { pages() }
            shutter()
            Box(Modifier.weight(1f), Alignment.Center) { finish() }
        }
    }
}

@Composable
private fun Shutter(enabled: Boolean, isWaiting: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val label = stringResource(R.string.camera_take_photo)
    val color = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else DISABLED_ALPHA)
    Box(modifier.size(SHUTTER_SIZE), Alignment.Center) {
        Canvas(
            Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .clickable(enabled, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label },
        ) {
            val ring = SHUTTER_RING.toPx()
            if (!isWaiting) drawCircle(color, radius = (size.minDimension - ring) / 2, style = Stroke(ring))
            drawCircle(color, radius = size.minDimension / 2 - 2 * ring)
        }
        if (isWaiting) CircularProgressIndicator(Modifier.fillMaxSize())
    }
}

@Composable
private fun PagesButton(pages: List<CapturedPage>, enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val label = pluralStringResource(R.plurals.camera_review_pages, pages.size, pages.size)
    BadgedBox(
        badge = { Badge { Text(pages.size.toString()) } },
        modifier.clickable(enabled, role = Role.Button, onClick = onClick).semantics(mergeDescendants = true) {
            contentDescription = label
        },
    ) {
        PagePicture(pages.last(), Modifier.size(width = 48.dp, height = 64.dp))
    }
}

@Composable
private fun PagePicture(page: CapturedPage, modifier: Modifier = Modifier) {
    val edge = if (page.cropFailed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline
    PageImage(
        page.shot,
        version = 0,
        contentDescription = null,
        modifier.clip(MaterialTheme.shapes.small).border(BorderStroke(if (page.cropFailed) 2.dp else 1.dp, edge), MaterialTheme.shapes.small),
        contentScale = ContentScale.Crop,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PageChooser(pages: List<CapturedPage>, onChoose: (index: Int) -> Unit, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismiss) {
        Text(
            stringResource(R.string.camera_choose_page),
            Modifier.padding(horizontal = 24.dp).semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 24.dp, vertical = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            itemsIndexed(pages, key = { _, page -> page.shot.path }) { index, page ->
                val label = stringResource(if (page.cropFailed) R.string.page_not_prepared else R.string.page_number, page.position)
                Column(
                    Modifier
                        .clip(MaterialTheme.shapes.small)
                        .clickable(role = Role.Button) { onChoose(index) }
                        .semantics(mergeDescendants = true) { contentDescription = label },
                    Arrangement.spacedBy(8.dp),
                    Alignment.CenterHorizontally,
                ) {
                    PagePicture(page, Modifier.size(width = 96.dp, height = 128.dp))
                    Text(page.position.toString(), style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

private val SHUTTER_SIZE = 80.dp
private val SHUTTER_RING = 4.dp
private const val DISABLED_ALPHA = 0.38f
