package com.juan23.freedocscanner.library

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal val CARD_MIN_WIDTH = 156.dp
internal val GRID_GAP = 12.dp
internal val SCREEN_MARGIN = 16.dp

/** Most paper is about this shape, upright. */
internal const val PAGE_ASPECT_RATIO = 3f / 4f

/** Keeps the cards clear of the bars, with [bottomRoom] for a part that floats over the grid. */
@Composable
@ReadOnlyComposable
internal fun gridPadding(bars: PaddingValues, bottomRoom: Dp = 0.dp): PaddingValues {
    val direction = LocalLayoutDirection.current
    return PaddingValues(
        start = bars.calculateStartPadding(direction) + SCREEN_MARGIN,
        top = bars.calculateTopPadding() + SCREEN_MARGIN,
        end = bars.calculateEndPadding(direction) + SCREEN_MARGIN,
        bottom = bars.calculateBottomPadding() + SCREEN_MARGIN + bottomRoom,
    )
}
