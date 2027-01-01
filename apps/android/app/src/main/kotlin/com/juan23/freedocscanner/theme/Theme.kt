package com.juan23.freedocscanner.theme

import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

/** Follows the phone's light or dark setting. */
@Composable
fun AppTheme(content: @Composable () -> Unit) = MaterialTheme(appColors(isSystemInDarkTheme()), content = content)

/** Always dark, for the screens where the photo is the content. */
@Composable
fun PhotoTheme(content: @Composable () -> Unit) {
    LightSystemBarIcons()
    MaterialTheme(appColors(isDark = true), content = content)
}

/** Keeps the icons of the system bars readable on a dark screen when the phone is in light mode. */
@Composable
private fun LightSystemBarIcons() {
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        val (statusBefore, navigationBefore) = bars.isAppearanceLightStatusBars to bars.isAppearanceLightNavigationBars
        bars.isAppearanceLightStatusBars = false
        bars.isAppearanceLightNavigationBars = false
        onDispose {
            bars.isAppearanceLightStatusBars = statusBefore
            bars.isAppearanceLightNavigationBars = navigationBefore
        }
    }
}

/** Keeps the icons of the system bars readable on the surface of a dialog that fills the screen. Call it inside the dialog. */
@Composable
fun DialogSystemBarIcons() {
    val window = (LocalView.current.parent as DialogWindowProvider).window
    val isLight = MaterialTheme.colorScheme.surface.luminance() > 0.5f
    SideEffect {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.isAppearanceLightStatusBars = isLight
        bars.isAppearanceLightNavigationBars = isLight
    }
}

@Composable
@ReadOnlyComposable
private fun appColors(isDark: Boolean): ColorScheme = when {
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S -> if (isDark) DarkColors else LightColors
    isDark -> dynamicDarkColorScheme(LocalContext.current)
    else -> dynamicLightColorScheme(LocalContext.current)
}

// Google's "fidelity" scheme for #2457E6, the blue of the app icon.
private val LightColors = lightColorScheme(
    primary = Color(0xFF003EC1),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFF2457E6),
    onPrimaryContainer = Color(0xFFDCE1FF),
    inversePrimary = Color(0xFFB7C4FF),
    secondary = Color(0xFF4B5B97),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFABBBFF),
    onSecondaryContainer = Color(0xFF394985),
    tertiary = Color(0xFF8B2D00),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFB33D00),
    onTertiaryContainer = Color(0xFFFFDBCF),
    background = Color(0xFFFAF8FF),
    onBackground = Color(0xFF191B24),
    surface = Color(0xFFFAF8FF),
    onSurface = Color(0xFF191B24),
    surfaceVariant = Color(0xFFE0E1F4),
    onSurfaceVariant = Color(0xFF434655),
    surfaceTint = Color(0xFF1850DF),
    inverseSurface = Color(0xFF2E3039),
    inverseOnSurface = Color(0xFFF0F0FC),
    error = Color(0xFFBA1A1A),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF93000A),
    outline = Color(0xFF747686),
    outlineVariant = Color(0xFFC4C5D8),
    scrim = Color(0xFF000000),
    surfaceBright = Color(0xFFFAF8FF),
    surfaceContainer = Color(0xFFEDEDF9),
    surfaceContainerHigh = Color(0xFFE7E7F3),
    surfaceContainerHighest = Color(0xFFE2E1ED),
    surfaceContainerLow = Color(0xFFF3F2FF),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceDim = Color(0xFFD9D9E5),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFB7C4FF),
    onPrimary = Color(0xFF002780),
    primaryContainer = Color(0xFF2457E6),
    onPrimaryContainer = Color(0xFFDCE1FF),
    inversePrimary = Color(0xFF1850DF),
    secondary = Color(0xFFB7C4FF),
    onSecondary = Color(0xFF1B2C66),
    secondaryContainer = Color(0xFF33437E),
    onSecondaryContainer = Color(0xFFA2B2F5),
    tertiary = Color(0xFFFFB59A),
    onTertiary = Color(0xFF5B1B00),
    tertiaryContainer = Color(0xFFB33D00),
    onTertiaryContainer = Color(0xFFFFDBCF),
    background = Color(0xFF11131B),
    onBackground = Color(0xFFE2E1ED),
    surface = Color(0xFF11131B),
    onSurface = Color(0xFFE2E1ED),
    surfaceVariant = Color(0xFF434655),
    onSurfaceVariant = Color(0xFFC4C5D8),
    surfaceTint = Color(0xFFB7C4FF),
    inverseSurface = Color(0xFFE2E1ED),
    inverseOnSurface = Color(0xFF2E3039),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
    outline = Color(0xFF8D90A1),
    outlineVariant = Color(0xFF434655),
    scrim = Color(0xFF000000),
    surfaceBright = Color(0xFF373942),
    surfaceContainer = Color(0xFF1D1F28),
    surfaceContainerHigh = Color(0xFF282A32),
    surfaceContainerHighest = Color(0xFF33343D),
    surfaceContainerLow = Color(0xFF191B24),
    surfaceContainerLowest = Color(0xFF0C0E16),
    surfaceDim = Color(0xFF11131B),
)
