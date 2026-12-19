package com.example.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class DawamThemeTest {
    @Test
    fun `light scheme uses shared Dawam web tokens`() {
        assertEquals(Color(0xFFFAFAFA), DawamLightColorScheme.background)
        assertEquals(Color(0xFFFFFFFF), DawamLightColorScheme.surface)
        assertEquals(Color(0xFFF0F0F0), DawamLightColorScheme.surfaceVariant)
        assertEquals(Color(0xFF000000), DawamLightColorScheme.primary)
        assertEquals(Color(0xFF3860BE), DawamLightColorScheme.tertiary)
        assertEquals(Color(0xFF555555), DawamLightColorScheme.onSurfaceVariant)
        assertEquals(Color(0xFFD8D8D8), DawamLightColorScheme.outline)
    }

    @Test
    fun `dark scheme uses shared Dawam web tokens`() {
        assertEquals(Color(0xFF000000), DawamDarkColorScheme.background)
        assertEquals(Color(0xFF121212), DawamDarkColorScheme.surface)
        assertEquals(Color(0xFF1A1A1A), DawamDarkColorScheme.surfaceVariant)
        assertEquals(Color(0xFFF0F0FA), DawamDarkColorScheme.primary)
        assertEquals(Color(0xFF3860BE), DawamDarkColorScheme.tertiary)
        assertEquals(Color(0xFF9A9AA2), DawamDarkColorScheme.onSurfaceVariant)
        assertEquals(Color(0xFF262626), DawamDarkColorScheme.outline)
    }

    @Test
    fun `cards and controls default to square Dawam shapes`() {
        val square = RoundedCornerShape(0.dp)
        assertEquals(square, DawamShapes.small)
        assertEquals(square, DawamShapes.medium)
        assertEquals(square, DawamShapes.large)
        assertEquals(square, DawamShapes.extraLarge)
    }

    @Test
    fun `Latin wordmark and Arabic UI have explicit font families`() {
        assertNotEquals(DawamLatin, IbmPlexSansArabic)
        assertEquals(IbmPlexSansArabic, AppTypography.bodyLarge.fontFamily)
        assertEquals(IbmPlexSansArabic, AppTypography.headlineMedium.fontFamily)
    }
}
