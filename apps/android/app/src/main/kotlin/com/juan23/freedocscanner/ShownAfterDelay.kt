package com.juan23.freedocscanner

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.delay

/** [value] once it has lasted a second, so that short work shows no progress. */
@Composable
internal fun <T : Any> shownAfterDelay(value: T?): T? {
    var isDue by remember { mutableStateOf(false) }
    val isWaiting = value != null
    LaunchedEffect(isWaiting) {
        isDue = false
        if (isWaiting) {
            delay(PROGRESS_DELAY)
            isDue = true
        }
    }
    return value.takeIf { isDue }
}

private val PROGRESS_DELAY = 1.seconds
