package com.juan23.freedocscanner.editor

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import kotlin.math.ceil
import kotlin.math.floor

internal val Filter?.hasStrength: Boolean get() = this != null && kind != FilterKind.ORIGINAL

internal val THUMBNAIL_SIZE = DpSize(width = 72.dp, height = 96.dp)

private val FILTER_NAMES = listOf(
    FilterKind.ORIGINAL to R.string.filter_original,
    FilterKind.CLEAN to R.string.filter_clean,
    FilterKind.GRAYSCALE to R.string.filter_grayscale,
)

/** The three filters as small pictures of the page. A new filter starts at Normal strength. */
@Composable
internal fun FilterThumbnails(
    thumbnails: Map<FilterKind, ImageBitmap>?,
    selected: FilterKind?,
    enabled: Boolean,
    onFilter: (Filter) -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHapticFeedback.current
    val group = stringResource(R.string.filter_title)
    Row(
        modifier.selectableGroup().semantics { contentDescription = group },
        Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally),
    ) {
        FILTER_NAMES.forEach { (kind, name) ->
            val isSelected = kind == selected
            val shape = MaterialTheme.shapes.medium
            val edge = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant
            Column(
                Modifier
                    .clip(shape)
                    .selectable(isSelected, enabled, Role.RadioButton) {
                        if (isSelected) return@selectable
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onFilter(Filter(kind))
                    }
                    .padding(4.dp),
                Arrangement.spacedBy(4.dp),
                Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier
                        .size(THUMBNAIL_SIZE)
                        .clip(shape)
                        .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                        .border(BorderStroke(if (isSelected) 3.dp else 1.dp, edge), shape),
                ) {
                    thumbnails?.get(kind)?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                }
                Text(
                    stringResource(name),
                    style = MaterialTheme.typography.labelLarge,
                    color = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/**
 * The strength of [filter]. [onPreview] gets each strength while the finger moves, and null when a release
 * changes nothing. [onFilter] gets the strength of a release.
 */
@Composable
internal fun StrengthSlider(
    filter: Filter,
    enabled: Boolean,
    onPreview: (Filter?) -> Unit,
    onFilter: (Filter) -> Unit,
    modifier: Modifier = Modifier,
) {
    var moved by remember(filter, enabled) { mutableStateOf<Double?>(null) }
    val strength = moved ?: filter.strength
    val haptics = LocalHapticFeedback.current
    val label = stringResource(R.string.editor_strength)
    val position = strengthName(strength)
    val state = rememberSliderState(
        strength.toFloat(),
        trackRange = Filter.LIGHT_STRENGTH.toFloat()..Filter.STRONG_STRENGTH.toFloat(),
    )
    SideEffect { state.value = strength.toFloat() }
    Row(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Text(stringResource(R.string.strength_light), style = MaterialTheme.typography.labelLarge)
        Slider(
            state = state,
            onValueChange = { raw ->
                val snapped = Filter.snapToNormal(raw.toDouble())
                if (snapped == Filter.NORMAL_STRENGTH && strength != Filter.NORMAL_STRENGTH) {
                    haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                }
                moved = snapped
                onPreview(filter.copy(strength = snapped))
            },
            modifier = Modifier.weight(1f).semantics {
                contentDescription = label
                stateDescription = position
            },
            enabled = enabled,
            onValueChangeFinished = {
                val released = moved
                if (released == null || released == filter.strength) {
                    moved = null
                    onPreview(null)
                } else {
                    onFilter(filter.copy(strength = released))
                }
            },
        )
        Text(stringResource(R.string.strength_strong), style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
@ReadOnlyComposable
private fun strengthName(strength: Double): String {
    val names = listOf(R.string.strength_light, R.string.strength_normal, R.string.strength_strong)
    val below = stringResource(names[floor(strength).toInt()])
    val above = stringResource(names[ceil(strength).toInt()])
    return if (below == above) below else stringResource(R.string.strength_between, below, above)
}
