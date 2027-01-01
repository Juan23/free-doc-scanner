package com.juan23.freedocscanner.editor

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.unit.toSize
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Our zoom: a pinch, a drag of the zoomed page, and a double tap. A drag of a page that is not zoomed
 * passes to the pager around it. [onHoldChange] tells when a long press starts and ends.
 */
@Composable
internal fun ZoomablePage(
    zoom: PageZoom,
    onZoomChange: (PageZoom) -> Unit,
    onHoldChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val current by rememberUpdatedState(zoom)
    val currentOnZoomChange by rememberUpdatedState(onZoomChange)
    val currentOnHoldChange by rememberUpdatedState(onHoldChange)
    val scope = rememberCoroutineScope()
    var movement by remember { mutableStateOf<Job?>(null) }
    val moveSmoothly = { start: PageZoom, end: PageZoom ->
        movement?.cancel()
        movement = scope.launch {
            animate(0f, 1f, animationSpec = tween(ZOOM_TIME_MS)) { fraction, _ -> currentOnZoomChange(start.towards(end, fraction)) }
        }
    }
    Box(
        modifier
            .clipToBounds()
            .pointerInput(Unit) {
                detectTapGestures(
                    onDoubleTap = { moveSmoothly(current, current.doubleTapped(it, size.toSize())) },
                    onLongPress = { currentOnHoldChange(true) },
                    onPress = {
                        try {
                            tryAwaitRelease()
                        } finally {
                            currentOnHoldChange(false)
                        }
                    },
                )
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    // The zoom that this gesture gave last, because [current] follows only with the next frame.
                    var moved: PageZoom? = null
                    var unseenPan = Offset.Zero
                    do {
                        val event = awaitPointerEvent()
                        val isPinch = event.changes.count { it.pressed } > 1
                        val centroid = event.calculateCentroid(useCurrent = false)
                        // The event of the last finger that lifts has no centroid.
                        if (centroid.isSpecified && (isPinch || (moved ?: current).isZoomed)) {
                            unseenPan += event.calculatePan()
                            // A tap and a hold allow the finger to shake.
                            if (moved != null || isPinch || unseenPan.getDistance() > viewConfiguration.touchSlop) {
                                movement?.cancel()
                                moved = (moved ?: current).pinched(centroid, unseenPan, event.calculateZoom(), size.toSize())
                                currentOnZoomChange(moved)
                                unseenPan = Offset.Zero
                                event.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        }
                    } while (event.changes.any { it.pressed })
                    moved?.let { if (it != it.settled()) moveSmoothly(it, it.settled()) }
                }
            }
            .graphicsLayer {
                scaleX = zoom.scale
                scaleY = zoom.scale
                translationX = zoom.offset.x
                translationY = zoom.offset.y
            },
    ) { content() }
}

private const val ZOOM_TIME_MS = 250
