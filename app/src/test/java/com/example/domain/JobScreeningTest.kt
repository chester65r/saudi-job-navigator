package com.example.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JobScreeningTest {
    private fun screen(
        description: String = "",
        title: String = "Sales Executive",
        location: String = "Jeddah, Saudi Arabia",
        countryCode: String = ""
    ) = JobScreening.screen(title, description, location, countryCode)

    @Test
    fun ordinarySaudiListingHasNoNotices() {
        val result = screen("Manage strategic accounts and partnerships")
        assertFalse(result.isOutsideSaudi)
        assertEquals(emptyList<String>(), result.notices)
    }

    @Test
    fun restrictionsAreReportedInEnglishAndArabic() {
        assertEquals(listOf(JobScreening.NOTICE_WOMEN_ONLY), screen("Female candidates only").notices)
        assertEquals(listOf(JobScreening.NOTICE_WOMEN_ONLY), screen("مطلوب موظفات فقط").notices)
        assertEquals(listOf(JobScreening.NOTICE_SAUDIS_ONLY), screen("Saudi nationals only").notices)
        assertEquals(listOf(JobScreening.NOTICE_SAUDIS_ONLY), screen("الوظيفة للسعوديين فقط").notices)
        assertFalse("a restriction never hides a job", screen("Saudi nationals only").isOutsideSaudi)
    }

    @Test
    fun negatedRestrictionsAreIgnored() {
        listOf(
            "This position is not female only.",
            "Female only is not a restriction for this position.",
            "The phrase Saudi nationals only is not a requirement for this role.",
            "هذا الشرط غير مطلوب: للسعوديين فقط"
        ).forEach { assertEquals(it, emptyList<String>(), screen(it).notices) }
    }

    @Test
    fun laterRealRestrictionIsFoundAfterANegatedOne() {
        val text = "Not female only in Riyadh. ${"A ".repeat(300)} In Jeddah: female only."
        assertEquals(listOf(JobScreening.NOTICE_WOMEN_ONLY), screen(text).notices)
    }

    @Test
    fun foreignWorkLocationsAreOutside() {
        assertTrue(screen(location = "Dubai, United Arab Emirates").isOutsideSaudi)
        assertTrue(screen(location = "Manama", countryCode = "BH").isOutsideSaudi)
        assertFalse(screen(location = "NEOM", countryCode = "sa").isOutsideSaudi)
        assertFalse(screen(location = "السعودية").isOutsideSaudi)
    }

    @Test
    fun saudiCustomersDoNotProveASaudiWorkLocation() {
        val result = screen("Serves customers in Saudi Arabia", location = "Remote")
        assertFalse(result.isOutsideSaudi)
        assertEquals(listOf(JobScreening.NOTICE_LOCATION_UNCONFIRMED), result.notices)
    }

    @Test
    fun duplicateKeyIgnoresCaseAndPunctuation() {
        assertEquals(
            JobScreening.duplicateKey("Example, Inc.", "Sales Manager"),
            JobScreening.duplicateKey("EXAMPLE INC", "sales-manager")
        )
        assertEquals("", JobScreening.duplicateKey("", "Sales Manager"))
    }
}
