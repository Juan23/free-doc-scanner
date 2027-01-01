package com.juan23.freedocscanner.editor

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.unit.toSize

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
    Box(
        modifier
            .clipToBounds()
            .pointerInput(Unit) {
                detectTapGestures(
                    onDoubleTap = { currentOnZoomChange(current.doubleTapped(it, size.toSize())) },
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
                    var isMoving = false
                    var unseenPan = Offset.Zero
                    do {
                        val event = awaitPointerEvent()
                        val isPinch = event.changes.count { it.pressed } > 1
                        val centroid = event.calculateCentroid(useCurrent = false)
                        // The event of the last finger that lifts has no centroid.
                        if (centroid.isSpecified && (isPinch || current.isZoomed)) {
                            unseenPan += event.calculatePan()
                            // A tap and a hold allow the finger to shake.
                            isMoving = isMoving || isPinch || unseenPan.getDistance() > viewConfiguration.touchSlop
                            if (isMoving) {
                                currentOnZoomChange(current.pinched(centroid, unseenPan, event.calculateZoom(), size.toSize()))
                                unseenPan = Offset.Zero
                                event.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        }
                    } while (event.changes.any { it.pressed })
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
