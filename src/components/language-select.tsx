import { setLang, useLang, useT } from "@/lib/i18n";

export function LanguageSelect() {
  const t = useT();
  const lang = useLang();
  return (
    <select
      suppressHydrationWarning
      className="menu !w-28"
      aria-label={t("Language")}
      value={lang}
      onChange={(event) => setLang(event.target.value === "ar" ? "ar" : "en")}
    >
      <option value="en">English</option>
      <option value="ar">العربية</option>
    </select>
  );
}
