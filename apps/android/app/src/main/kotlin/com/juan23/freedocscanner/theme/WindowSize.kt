package com.juan23.freedocscanner.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp

/** A turned phone: wider than tall, and of Material's compact height. */
@Composable
fun isTurnedPhone(): Boolean {
    val size = LocalWindowInfo.current.containerDpSize
    return size.height < 480.dp && size.width > size.height
}

/** At least Material's medium width. */
@Composable
fun isWideWindow(): Boolean = LocalWindowInfo.current.containerDpSize.width >= 600.dp
