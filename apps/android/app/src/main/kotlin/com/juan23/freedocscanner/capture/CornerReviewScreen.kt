package com.juan23.freedocscanner.capture

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.center
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.toIntSize
import androidx.compose.ui.unit.toOffset
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Point
import com.juan23.freedocscanner.scan.Review
import kotlin.math.max
import kotlin.math.min

/** The photo with the page's corners to correct. [picture] is the whole photo of [review], upright, at any size. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun CornerReviewScreen(
    review: Review<*>,
    picture: ImageBitmap,
    isBusy: Boolean,
    onMoveCorner: (index: Int, to: Point) -> Unit,
    onRetake: () -> Unit,
    onNextPage: () -> Unit,
    onFinish: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val actions: @Composable () -> Unit = {
        TextButton(onRetake, enabled = !isBusy) { Text(stringResource(R.string.review_retake)) }
        FilledTonalButton(onNextPage, enabled = !isBusy) { Text(stringResource(R.string.review_next_page)) }
        Button(onFinish, enabled = !isBusy) { Text(stringResource(R.string.review_finish)) }
    }
    val back: @Composable () -> Unit = {
        IconButton(onBack, enabled = !isBusy) {
            Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.review_back))
        }
    }
    val title: @Composable () -> Unit = { Text(stringResource(R.string.page_number, review.position)) }
    BoxWithConstraints(modifier) {
        val isWide = maxWidth > maxHeight
        Scaffold(
            topBar = { if (!isWide) TopAppBar(title, navigationIcon = back) },
            bottomBar = {
                if (isWide) return@Scaffold
                val insets = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)
                FlowRow(
                    Modifier.fillMaxWidth().windowInsetsPadding(insets).padding(horizontal = 16.dp, vertical = 8.dp),
                    Arrangement.spacedBy(8.dp, Alignment.End),
                    Arrangement.spacedBy(8.dp),
                ) { actions() }
            },
            contentWindowInsets = WindowInsets.safeDrawing,
        ) { bars ->
            Row(Modifier.fillMaxSize().padding(bars)) {
                if (isWide) back()
                CornerEditor(review, picture, enabled = !isBusy, onMoveCorner, Modifier.weight(1f).fillMaxHeight())
                if (isWide) {
                    Column(
                        Modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(end = 16.dp),
                        Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
                        Alignment.CenterHorizontally,
                    ) {
                        ProvideTextStyle(MaterialTheme.typography.titleLarge, title)
                        actions()
                    }
                }
            }
        }
    }
}

/** The room around the photo: half of a corner handle, or more where a swipe from the screen's edge starts. */
@Composable
private fun photoSpace(editor: IntSize): Rect {
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val swipes = WindowInsets.systemGestures.exclude(WindowInsets.safeDrawing)
    val handle = with(density) { HANDLE_TARGET.roundToPx() / 2 }
    return Rect(
        left = max(handle, swipes.getLeft(density, direction)).toFloat(),
        top = handle.toFloat(),
        right = (editor.width - max(handle, swipes.getRight(density, direction))).toFloat(),
        bottom = (editor.height - max(handle, swipes.getBottom(density))).toFloat(),
    )
}

@Composable
private fun CornerEditor(
    review: Review<*>,
    picture: ImageBitmap,
    enabled: Boolean,
    onMoveCorner: (index: Int, to: Point) -> Unit,
    modifier: Modifier = Modifier,
) {
    var finger by remember { mutableStateOf<Offset?>(null) }
    var held by remember { mutableStateOf<Int?>(null) }
    val corners by rememberUpdatedState(review.corners)
    val currentOnMoveCorner by rememberUpdatedState(onMoveCorner)
    val haptics = LocalHapticFeedback.current
    val colors = MaterialTheme.colorScheme
    val description = stringResource(R.string.review_photo)
    BoxWithConstraints(modifier, AbsoluteAlignment.TopLeft) {
        val photoSpace = photoSpace(IntSize(constraints.maxWidth, constraints.maxHeight))
        val frame = remember(review.photo.width, review.photo.height, photoSpace) {
            PhotoFrame(review.photo.width, review.photo.height, photoSpace)
        }
        Canvas(
            Modifier
                .fillMaxSize()
                .semantics { contentDescription = description }
                .pointerInput(frame, enabled) {
                    if (!enabled) return@pointerInput
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        val index = frame.cornerAt(down.position, corners, HANDLE_TARGET.toPx()) ?: return@awaitEachGesture
                        val start = corners.corners[index]
                        haptics.performHapticFeedback(HapticFeedbackType.VirtualKey)
                        down.consume()
                        held = index
                        finger = down.position
                        drag(down.id) { change ->
                            change.consume()
                            finger = change.position
                            currentOnMoveCorner(index, frame.dragged(start, change.position - down.position))
                        }
                        held = null
                        finger = null
                    }
                },
        ) {
            if (frame.scale <= 0f) return@Canvas
            drawImage(picture, dstOffset = frame.topLeft.round(), dstSize = IntSize(frame.size.width.toInt(), frame.size.height.toInt()))
            val onScreen = corners.corners.map(frame::onScreen)
            val outline = Path().apply {
                onScreen.forEachIndexed { index, corner -> if (index == 0) moveTo(corner.x, corner.y) else lineTo(corner.x, corner.y) }
                close()
            }
            drawPath(outline, colors.primary.copy(alpha = OUTLINE_FILL_ALPHA))
            // The dark edge shows the line on pale paper.
            drawPath(outline, colors.scrim, style = Stroke(OUTLINE_WIDTH.toPx() * 2))
            drawPath(outline, colors.primary, style = Stroke(OUTLINE_WIDTH.toPx()))
            onScreen.forEach { corner ->
                drawCircle(colors.onSurface, HANDLE_RADIUS.toPx(), corner)
                drawCircle(colors.scrim, HANDLE_RADIUS.toPx(), corner, style = Stroke(OUTLINE_WIDTH.toPx() * 2))
                drawCircle(colors.primary, HANDLE_RADIUS.toPx(), corner, style = Stroke(OUTLINE_WIDTH.toPx()))
            }
            val at = finger
            val corner = held
            if (at != null && corner != null) drawMagnifier(picture, frame, corners.corners[corner], at, colors.onSurface, colors.scrim)
        }
        CornerActions(review, frame, enabled, onMoveCorner)
    }
}

private fun DrawScope.drawMagnifier(
    picture: ImageBitmap,
    frame: PhotoFrame,
    corner: Point,
    finger: Offset,
    line: Color,
    shadow: Color,
) {
    val diameter = min(MAGNIFIER_SIZE.toPx(), min(size.width / 2 - MAGNIFIER_GAP.toPx(), size.height))
    if (diameter <= 0f) return
    val centre = magnifierCentre(finger, size, diameter, MAGNIFIER_GAP.toPx(), MAGNIFIER_INSET.toPx())
    val lens = Path().apply { addOval(Rect(centre, diameter / 2)) }
    val detail = frame.scale * MAGNIFIER_ZOOM
    clipPath(lens) {
        drawRect(shadow, centre - Offset(diameter, diameter) / 2f, Size(diameter, diameter))
        drawImage(
            picture,
            dstOffset = IntOffset((centre.x - corner.x * detail).toInt(), (centre.y - corner.y * detail).toInt()),
            dstSize = (frame.size * MAGNIFIER_ZOOM).toIntSize(),
        )
        val arm = min(CROSSHAIR_ARM.toPx(), diameter / 4)
        for ((color, width) in listOf(shadow to 3.dp, line to 1.dp)) {
            drawLine(color, centre - Offset(arm, 0f), centre + Offset(arm, 0f), width.toPx())
            drawLine(color, centre - Offset(0f, arm), centre + Offset(0f, arm), width.toPx())
        }
    }
    drawCircle(line, diameter / 2, centre, style = Stroke(OUTLINE_WIDTH.toPx()))
}

/** Lets a screen reader move each corner in steps. */
@Composable
private fun CornerActions(review: Review<*>, frame: PhotoFrame, enabled: Boolean, onMoveCorner: (index: Int, to: Point) -> Unit) {
    val reach = with(LocalDensity.current) { HANDLE_TARGET.toPx() }
    val step = max(review.photo.width, review.photo.height) / ACCESSIBLE_STEPS
    val moves = listOf(
        stringResource(R.string.review_move_up) to Point(0.0, -step),
        stringResource(R.string.review_move_down) to Point(0.0, step),
        stringResource(R.string.review_move_left) to Point(-step, 0.0),
        stringResource(R.string.review_move_right) to Point(step, 0.0),
    )
    CORNER_NAMES.forEachIndexed { index, name ->
        val corner = review.corners.corners[index]
        val label = stringResource(name)
        Box(
            Modifier
                .absoluteOffset { frame.onScreen(corner).round() - IntOffset(HANDLE_TARGET.roundToPx() / 2, HANDLE_TARGET.roundToPx() / 2) }
                .size(HANDLE_TARGET)
                .systemGestureExclusion { Rect(it.size.center.toOffset(), reach) }
                .semantics {
                    contentDescription = label
                    if (enabled) {
                        customActions = moves.map { (move, by) ->
                            CustomAccessibilityAction(move) {
                                onMoveCorner(index, Point(corner.x + by.x, corner.y + by.y))
                                true
                            }
                        }
                    }
                },
        )
    }
}

private val CORNER_NAMES = listOf(
    R.string.review_corner_top_left,
    R.string.review_corner_top_right,
    R.string.review_corner_bottom_right,
    R.string.review_corner_bottom_left,
)
private val HANDLE_TARGET = 48.dp
private val HANDLE_RADIUS = 12.dp
private val OUTLINE_WIDTH = 2.dp
private const val OUTLINE_FILL_ALPHA = 0.1f
private val MAGNIFIER_SIZE = 108.dp
private val MAGNIFIER_GAP = 28.dp
private val MAGNIFIER_INSET = 4.dp
private const val MAGNIFIER_ZOOM = 3f
private val CROSSHAIR_ARM = 12.dp
private const val ACCESSIBLE_STEPS = 50.0
