package com.example.domain

import java.net.URLEncoder
import java.nio.charset.StandardCharsets

data class JobSource(
    val id: String,
    val name: String,
    val note: String,
    val buildUrl: (role: String, cityId: String) -> String
)

data class CityOption(
    val id: String,
    val name: String
)

enum class RecommendationLanguage(val key: String, val shortLabel: String, val label: String) {
    BILINGUAL("bilingual", "عربي + EN", "عربي + مسميات إنجليزية"),
    ARABIC("ar", "عربي", "عربي بالكامل"),
    ENGLISH("en", "EN", "English");

    companion object {
        fun fromKey(key: String): RecommendationLanguage =
            entries.firstOrNull { it.key == key } ?: BILINGUAL
    }
}

data class UserProfile(
    val name: String,
    val phone: String,
    val email: String,
    val linkedin: String,
    val city: String,
    val cvSummary: String = "",
    val dailyGoalTarget: Int = 5,
    val recommendationLang: RecommendationLanguage = RecommendationLanguage.BILINGUAL
)

object JobNavigatorCatalog {
    private fun slug(value: String): String =
        value.lowercase().trim().replace(Regex("\\s+"), "-")

    private fun enc(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.toString()).replace("+", "%20")

    private fun loc(cityId: String): String =
        if (cityId == "all") "Saudi Arabia" else "$cityId, Saudi Arabia"

    val primarySources: List<JobSource> = listOf(
        JobSource(
            id = "indeed",
            name = "Indeed",
            note = "التقديم السريع متاح في كثير من الإعلانات",
            buildUrl = { r, c ->
                "https://sa.indeed.com/jobs?q=${enc(r)}&l=${enc(if (c == "all") "" else c)}&sort=date"
            }
        ),
        JobSource(
            id = "linkedin",
            name = "LinkedIn",
            note = "مفلتر على Easy Apply — آخر أسبوع",
            buildUrl = { r, c ->
                "https://www.linkedin.com/jobs/search/?keywords=${enc(r)}&location=${enc(loc(c))}&f_AL=true&f_TPR=r604800"
            }
        ),
        JobSource(
            id = "bayt",
            name = "Bayt",
            note = "أكبر موقع وظائف خليجي",
            buildUrl = { r, _ ->
                "https://www.bayt.com/en/saudi-arabia/jobs/${slug(r)}-jobs/"
            }
        ),
        JobSource(
            id = "naukri",
            name = "Naukri",
            note = "وظائف السعودية على Naukri",
            buildUrl = { r, _ ->
                "https://www.naukri.com/${slug(r)}-jobs-in-saudi-arabia"
            }
        ),
        JobSource(
            id = "naukrigulf",
            name = "Naukri Gulf",
            note = "وظائف الخليج",
            buildUrl = { r, _ ->
                "https://www.naukrigulf.com/${slug(r)}-jobs-in-saudi-arabia"
            }
        ),
        JobSource(
            id = "google",
            name = "Google",
            note = "بحث Google للوظائف من كل المواقع",
            buildUrl = { r, c ->
                "https://www.google.com/search?q=${enc("$r jobs ${loc(c)}")}&ibp=htl;jobs"
            }
        )
    )

    val extraSources: List<JobSource> = listOf(
        JobSource(
            id = "gulftalent",
            name = "GulfTalent",
            note = "وظائف شركات كبرى",
            buildUrl = { r, _ ->
                "https://www.gulftalent.com/saudi-arabia/jobs/title/${slug(r)}"
            }
        ),
        JobSource(
            id = "tanqeeb",
            name = "تنقيب",
            note = "يجمع إعلانات من مواقع كثيرة",
            buildUrl = { r, _ ->
                "https://saudi.tanqeeb.com/en/jobs/search?keywords=${enc(r)}"
            }
        ),
        JobSource(
            id = "glassdoor",
            name = "Glassdoor",
            note = "عبر Google",
            buildUrl = { r, c ->
                "https://www.google.com/search?q=${enc("site:glassdoor.com $r ${loc(c)}")}"
            }
        ),
        JobSource(
            id = "jadarat",
            name = "جدارات",
            note = "المنصة الوطنية للتوظيف",
            buildUrl = { _, _ -> "https://jadarat.sa/" }
        ),
        JobSource(
            id = "emails",
            name = "إعلانات فيها إيميل",
            note = "Google: إعلانات تطلب إرسال السيرة بالإيميل",
            buildUrl = { r, c ->
                "https://www.google.com/search?q=${enc("\"$r\" \"${loc(c)}\" \"send your CV\" \"@gmail.com\" OR \"@\"")}&tbs=qdr:w"
            }
        )
    )

    val allSources: List<JobSource> = primarySources + extraSources

    val defaultRoles: List<String> = listOf(
        "Sales Specialist",
        "Sales Consultant",
        "Sales Executive",
        "Salesman",
        "Business Development Executive",
        "Business Development Specialist",
        "Business Development Consultant"
    )

    val suggestedRoles: List<String> = listOf(
        "Key Account Manager",
        "Business Development Manager",
        "Account Executive",
        "Partnerships Manager",
        "B2B Sales Manager"
    )

    val cities: List<CityOption> = listOf(
        CityOption("all", "كل المملكة العربية السعودية"),
        CityOption("Riyadh", "الرياض"),
        CityOption("Jeddah", "جدة"),
        CityOption("Dammam", "الدمام"),
        CityOption("Khobar", "الخبر"),
        CityOption("Makkah", "مكة"),
        CityOption("Madinah", "المدينة"),
        CityOption("Taif", "الطائف"),
        CityOption("Tabuk", "تبوك"),
        CityOption("Abha", "أبها")
    )

    fun cityName(id: String): String =
        cities.find { it.id == id }?.name ?: id

    // Personal contact details must be supplied in the signed-in user's private profile.
    val profile = UserProfile(
        name = "",
        phone = "",
        email = "",
        linkedin = "",
        city = "Jeddah"
    )

    val tips: List<String> = listOf(
        "قدّم في أول 48 ساعة من نشر الإعلان — فرص الرد أعلى بكثير.",
        "في LinkedIn فعّل «Open to Work» وتنبيهات الوظائف لكل مسمى.",
        "أرسل رسالة قصيرة لمسؤول التوظيف بعد التقديم مباشرة.",
        "تابع بعد 5–7 أيام إن لم يصلك رد — زر «Gmail: متابعة» في طلباتي.",
        "اذكر أرقامك: 110–125% من التارجت، Top 5% في stc.",
        "سجّل في جدارات — كثير من الشركات تشترطه."
    )

    fun coverLetter(
        role: String,
        company: String? = null,
        userProfile: UserProfile = profile
    ): String {
        val cleanCompany = company?.trim()?.takeIf { it.isNotEmpty() }
        val to = if (cleanCompany != null) "the $cleanCompany hiring team" else "Hiring Manager"
        val atCompany = if (cleanCompany != null) " at $cleanCompany" else ""
        val contactLine = listOf(userProfile.phone, userProfile.email)
            .filter { it.isNotBlank() }
            .joinToString(" | ")
        val city = userProfile.city.ifBlank { "Jeddah" }
        return buildString {
            appendLine("Dear $to,")
            appendLine()
            appendLine("I am applying for the $role position$atCompany. I am a B2B Sales and Business Development professional with 7+ years of experience in Saudi Arabia and Egypt, currently a Key Account Manager in $city.")
            appendLine()
            appendLine("Highlights:")
            appendLine("• Delivered 110–125% of monthly revenue targets at noon Food")
            appendLine("• Onboarded 55+ restaurant-chain branches across Western Saudi Arabia")
            appendLine("• Top 5% of nationwide stc sales achievers in 2023")
            appendLine("• Increased lead-to-close conversion by 22% and cut deal-closing time by 30%")
            appendLine()
            appendLine("I am based in $city and open to opportunities across KSA. My CV is attached. I would welcome a short call at your convenience.")
            appendLine()
            appendLine("Best regards,")
            appendLine(userProfile.name.ifBlank { profile.name })
            if (contactLine.isNotEmpty()) appendLine(contactLine)
            if (userProfile.linkedin.isNotBlank()) append(userProfile.linkedin)
        }.trimEnd()
    }

    fun followUpLetter(
        role: String,
        company: String? = null,
        userProfile: UserProfile = profile
    ): String {
        val cleanCompany = company?.trim()?.takeIf { it.isNotEmpty() }
        val atCompany = if (cleanCompany != null) " at $cleanCompany" else ""
        return buildString {
            appendLine("Dear Hiring Team,")
            appendLine()
            appendLine("I applied for the $role role$atCompany and wanted to follow up on my application. I remain very interested and available for a call.")
            appendLine()
            appendLine("Best regards,")
            appendLine(userProfile.name.ifBlank { profile.name })
            if (userProfile.phone.isNotBlank()) append(userProfile.phone)
        }.trimEnd()
    }

    fun gmailLink(to: String, subject: String, body: String): String =
        "https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to)}&su=${enc(subject)}&body=${enc(body)}"

    fun mailtoLink(to: String, subject: String, body: String): String =
        "mailto:$to?subject=${enc(subject)}&body=${enc(body)}"

    fun whatsappLink(phone: String, text: String): String {
        val digits = phone.filter { it.isDigit() }
        return "https://wa.me/$digits?text=${enc(text)}"
    }

    fun outlookLink(to: String, subject: String, body: String): String =
        "https://outlook.office.com/mail/deeplink/compose?to=${enc(to)}&subject=${enc(subject)}&body=${enc(body)}"

    fun linkedInRecruiterLink(company: String): String =
        "https://www.linkedin.com/search/results/people/?keywords=${enc("${company.trim()} recruiter")}"
}
