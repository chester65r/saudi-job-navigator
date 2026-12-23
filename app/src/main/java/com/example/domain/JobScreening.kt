package com.example.domain

import java.text.Normalizer
import java.util.Locale

/**
 * Deterministic checks on a live listing. Eligibility wording is only pointed
 * out, never used to hide a job: whether it applies depends on the person, and
 * the app does not know (or ask) their nationality or sex.
 */
data class JobScreeningResult(
    /** The employer states a work location outside Saudi Arabia. */
    val isOutsideSaudi: Boolean,
    /** Short Arabic notes to check on the official post. */
    val notices: List<String>
)

object JobScreening {
    const val NOTICE_WOMEN_ONLY = "الإعلان يذكر أنه للنساء فقط"
    const val NOTICE_SAUDIS_ONLY = "الإعلان يذكر أنه للسعوديين فقط"
    const val NOTICE_LOCATION_UNCONFIRMED = "الموقع داخل السعودية غير مؤكد"

    private val womenOnlyTerms = normalizedAll(
        "female only", "females only", "women only", "ladies only", "female candidates only",
        "للنساء فقط", "للسيدات فقط", "للإناث فقط", "نساء فقط", "سيدات فقط", "مطلوب موظفات فقط"
    )

    private val saudisOnlyTerms = normalizedAll(
        "saudi nationals only", "saudis only", "saudi national only", "saudi only",
        "سعوديين فقط", "السعوديين فقط", "للسعوديين فقط", "سعودي الجنسية فقط",
        "للمواطنين السعوديين فقط"
    )

    private val saudiPlaces = normalizedAll(
        "saudi arabia", "ksa", "riyadh", "jeddah", "dammam", "khobar", "mecca", "makkah",
        "medina", "madinah", "taif", "tabuk", "abha", "jubail", "yanbu", "السعودية",
        "الرياض", "جدة", "الدمام", "الخبر", "مكة", "المدينة المنورة", "الطائف", "تبوك", "أبها"
    )

    private val foreignPlaces = normalizedAll(
        "united arab emirates", "uae", "dubai", "abu dhabi", "qatar", "doha", "kuwait", "bahrain",
        "oman", "egypt", "cairo", "jordan", "united kingdom", "usa", "united states"
    )

    private val negationsBefore = normalizedAll(
        "not", "isn't", "aren't", "no longer", "not restricted to", "not limited to", "not a",
        "not an", "not the", "not necessarily", "ليس", "ليست", "ليس شرطا", "ليست شرطا", "غير",
        "غير مطلوب", "لا يشترط", "لا يقتصر", "غير مخصص", "غير مقتصر"
    )

    private val negationsAfter = normalizedAll(
        "is not required", "are not required", "isn't required", "is not a requirement",
        "is not mandatory", "not a requirement", "is not a restriction", "is not restricted",
        "not a restriction", "غير مطلوب", "ليس شرطا", "ليست شرطا"
    )

    fun normalize(value: String): String =
        Normalizer.normalize(value.lowercase(Locale.ROOT), Normalizer.Form.NFD)
            .replace(Regex("\\p{Mn}+"), "")
            .replace(Regex("[^a-z0-9\\u0600-\\u06FF]+"), " ")
            .trim()

    private fun normalizedAll(vararg values: String): List<String> = values.map(::normalize)

    /** Same employer and title, ignoring case and punctuation; blank when unknown. */
    fun duplicateKey(company: String, title: String): String {
        val normalizedCompany = normalize(company)
        val normalizedTitle = normalize(title)
        return if (normalizedCompany.isEmpty() || normalizedTitle.isEmpty()) ""
        else "$normalizedCompany|$normalizedTitle"
    }

    fun screen(
        title: String,
        description: String,
        location: String,
        countryCode: String = ""
    ): JobScreeningResult {
        val text = " ${normalize("$title $description")} "
        val place = " ${normalize(location)} "
        val country = countryCode.trim().uppercase(Locale.ROOT)
        val isSaudi = country == "SA" || saudiPlaces.any { " $it " in place }
        val isOutside = !isSaudi &&
            (country.matches(Regex("[A-Z]{2}")) || foreignPlaces.any { " $it " in place })

        return JobScreeningResult(
            isOutsideSaudi = isOutside,
            notices = buildList {
                if (statesRestriction(text, womenOnlyTerms)) add(NOTICE_WOMEN_ONLY)
                if (statesRestriction(text, saudisOnlyTerms)) add(NOTICE_SAUDIS_ONLY)
                if (!isSaudi && !isOutside) add(NOTICE_LOCATION_UNCONFIRMED)
            }
        )
    }

    private fun statesRestriction(text: String, terms: List<String>): Boolean = terms.any { term ->
        generateSequence(text.indexOf(" $term ").takeIf { it >= 0 }) { previous ->
            text.indexOf(" $term ", previous + 1).takeIf { it >= 0 }
        }.any { index ->
            val before = " ${text.substring(0, index).trim()}"
            val after = "${text.substring(index + term.length + 2).trim()} "
            negationsBefore.none { before.endsWith(" $it") } &&
                negationsAfter.none { after.startsWith("$it ") }
        }
    }
}
