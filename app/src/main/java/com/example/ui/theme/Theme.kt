package com.example.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

internal val DawamLightColorScheme = lightColorScheme(
    primary = DawamLightPrimary,
    onPrimary = DawamLightOnPrimary,
    primaryContainer = DawamLightSurfaceVariant,
    onPrimaryContainer = DawamLightForeground,
    secondary = DawamLightSurfaceVariant,
    onSecondary = DawamLightForeground,
    secondaryContainer = DawamLightSurfaceVariant,
    onSecondaryContainer = DawamLightForeground,
    tertiary = DawamLightAccent,
    onTertiary = DawamLightOnAccent,
    tertiaryContainer = DawamLightAccent,
    onTertiaryContainer = DawamLightOnAccent,
    background = DawamLightBackground,
    onBackground = DawamLightForeground,
    surface = DawamLightSurface,
    onSurface = DawamLightForeground,
    surfaceVariant = DawamLightSurfaceVariant,
    onSurfaceVariant = DawamLightMuted,
    outline = DawamLightBorder,
    outlineVariant = DawamLightBorder,
    error = DawamLightError,
    onError = DawamLightOnError
)

internal val DawamDarkColorScheme = darkColorScheme(
    primary = DawamDarkPrimary,
    onPrimary = DawamDarkOnPrimary,
    primaryContainer = DawamDarkSurfaceVariant,
    onPrimaryContainer = DawamDarkForeground,
    secondary = DawamDarkSurfaceVariant,
    onSecondary = DawamDarkForeground,
    secondaryContainer = DawamDarkSurfaceVariant,
    onSecondaryContainer = DawamDarkForeground,
    tertiary = DawamDarkAccent,
    onTertiary = DawamDarkOnAccent,
    tertiaryContainer = DawamDarkAccent,
    onTertiaryContainer = DawamDarkOnAccent,
    background = DawamDarkBackground,
    onBackground = DawamDarkForeground,
    surface = DawamDarkSurface,
    onSurface = DawamDarkForeground,
    surfaceVariant = DawamDarkSurfaceVariant,
    onSurfaceVariant = DawamDarkMuted,
    outline = DawamDarkBorder,
    outlineVariant = DawamDarkBorder,
    error = DawamDarkError,
    onError = DawamDarkOnError
)

// Dawam uses square cards and controls. Individual avatar/status indicators can
// still opt into a circular shape where the web interface does so.
internal val DawamShapes = Shapes(
    small = RoundedCornerShape(0.dp),
    medium = RoundedCornerShape(0.dp),
    large = RoundedCornerShape(0.dp),
    extraLarge = RoundedCornerShape(0.dp)
)

@Composable
fun DawamTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DawamDarkColorScheme else DawamLightColorScheme,
        typography = AppTypography,
        shapes = DawamShapes,
        content = content
    )
}
