export type City = { id: string; name: string };

export type JobSource = {
  id: string;
  name: string;
  note: string;
  tier: "primary" | "extra";
  buildUrl: (role: string, cityId: string) => string;
};

export type AppStatus =
  | "opened"
  | "applied"
  | "contacted"
  | "interview"
  | "offer"
  | "rejected";

export type LetterLang = "bilingual" | "ar" | "en";

export const statuses = [
  { key: "opened", label: "Opened" },
  { key: "applied", label: "Applied" },
  { key: "contacted", label: "Contacted" },
  { key: "interview", label: "Interview" },
  { key: "offer", label: "Offer" },
  { key: "rejected", label: "Closed" },
] as const satisfies readonly { key: AppStatus; label: string }[];

export const cities: City[] = [
  { id: "all", name: "All Saudi Arabia" },
  { id: "Riyadh", name: "Riyadh" },
  { id: "Jeddah", name: "Jeddah" },
  { id: "Dammam", name: "Dammam" },
  { id: "Khobar", name: "Khobar" },
  { id: "Makkah", name: "Makkah" },
  { id: "Madinah", name: "Madinah" },
  { id: "Taif", name: "Taif" },
  { id: "Tabuk", name: "Tabuk" },
  { id: "Abha", name: "Abha" },
];

function slug(value: string) {
  return value.toLowerCase().trim().replace(/\s+/g, "-");
}

function enc(value: string) {
  return encodeURIComponent(value);
}

function loc(cityId: string) {
  return cityId === "all" ? "Saudi Arabia" : `${cityId}, Saudi Arabia`;
}

export const sources: JobSource[] = [
  {
    id: "indeed",
    name: "Indeed",
    note: "Newest Saudi listings, quick apply on many posts",
    tier: "primary",
    buildUrl: (role, cityId) =>
      `https://sa.indeed.com/jobs?q=${enc(role)}&l=${enc(cityId === "all" ? "" : cityId)}&sort=date`,
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    note: "Easy Apply, posted in the last week",
    tier: "primary",
    buildUrl: (role, cityId) =>
      `https://www.linkedin.com/jobs/search/?keywords=${enc(role)}&location=${enc(loc(cityId))}&f_AL=true&f_TPR=r604800`,
  },
  {
    id: "bayt",
    name: "Bayt",
    note: "Largest Gulf board, Saudi filter",
    tier: "primary",
    buildUrl: (role) => `https://www.bayt.com/en/saudi-arabia/jobs/${slug(role)}-jobs/`,
  },
  {
    id: "naukri",
    name: "Naukri",
    note: "Saudi roles on Naukri",
    tier: "primary",
    buildUrl: (role) => `https://www.naukri.com/${slug(role)}-jobs-in-saudi-arabia`,
  },
  {
    id: "naukrigulf",
    name: "Naukri Gulf",
    note: "Gulf listings, Saudi Arabia",
    tier: "primary",
    buildUrl: (role) => `https://www.naukrigulf.com/${slug(role)}-jobs-in-saudi-arabia`,
  },
  {
    id: "google",
    name: "Google",
    note: "Jobs gathered across sites",
    tier: "primary",
    buildUrl: (role, cityId) =>
      `https://www.google.com/search?q=${enc(`${role} jobs ${loc(cityId)}`)}&ibp=htl;jobs`,
  },
  {
    id: "gulftalent",
    name: "GulfTalent",
    note: "Larger Saudi employers",
    tier: "extra",
    buildUrl: (role) => `https://www.gulftalent.com/saudi-arabia/jobs/title/${slug(role)}`,
  },
  {
    id: "tanqeeb",
    name: "Tanqeeb",
    note: "Aggregated Saudi posts",
    tier: "extra",
    buildUrl: (role) => `https://saudi.tanqeeb.com/en/jobs/search?keywords=${enc(role)}`,
  },
  {
    id: "glassdoor",
    name: "Glassdoor",
    note: "Via Google, Saudi location",
    tier: "extra",
    buildUrl: (role, cityId) =>
      `https://www.google.com/search?q=${enc(`site:glassdoor.com ${role} ${loc(cityId)}`)}`,
  },
  {
    id: "jadarat",
    name: "Jadarat",
    note: "National employment platform",
    tier: "extra",
    buildUrl: () => "https://jadarat.sa/",
  },
  {
    id: "emails",
    name: "Email posts",
    note: "Ads that ask for a CV by email",
    tier: "extra",
    buildUrl: (role, cityId) =>
      `https://www.google.com/search?q=${enc(`"${role}" "${loc(cityId)}" "send your CV" "@"`)}&tbs=qdr:w`,
  },
];

export const defaultRoles = [
  "Sales Specialist",
  "Sales Consultant",
  "Sales Executive",
  "Salesman",
  "Business Development Executive",
  "Business Development Specialist",
  "Business Development Consultant",
];

export const suggestedRoles = [
  "Key Account Manager",
  "Business Development Manager",
  "Account Executive",
  "Partnerships Manager",
  "B2B Sales Manager",
];

export const tips = [
  "قدّم في أول 48 ساعة من نشر الإعلان — فرص الرد أعلى.",
  "في LinkedIn فعّل Open to Work وتنبيهات كل مسمى.",
  "أرسل رسالة قصيرة لمسؤول التوظيف بعد التقديم مباشرة.",
  "تابع بعد 5–7 أيام إن لم يصلك رد.",
  "اكتب إنجازاتك أنت فقط، بأرقام موثّقة.",
  "سجّل في جدارات — كثير من الشركات تشترطه.",
];

export function cityName(id: string) {
  return cities.find((city) => city.id === id)?.name ?? id;
}

export function sourceById(id: string) {
  return sources.find((source) => source.id === id);
}

export function statusLabel(key: AppStatus) {
  return statuses.find((status) => status.key === key)?.label ?? key;
}

export type SearchLink = {
  role: string;
  sourceId: string;
  sourceName: string;
  note: string;
  url: string;
};

export function buildSearchLinks(roles: string[], sourceIds: string[], cityId: string): SearchLink[] {
  const picked = sources.filter((source) => sourceIds.includes(source.id));
  return roles.flatMap((role) =>
    picked.map((source) => ({
      role,
      sourceId: source.id,
      sourceName: source.name,
      note: source.note,
      url: source.buildUrl(role, cityId),
    })),
  );
}

export type LetterProfile = {
  name: string;
  phone: string;
  email: string;
  linkedin: string;
  cvSummary: string;
};

function contactLines(profile: LetterProfile) {
  return [profile.phone, profile.email, profile.linkedin].map((line) => line.trim()).filter(Boolean);
}

export function coverLetter(
  role: string,
  company: string,
  profile: LetterProfile,
  lang: LetterLang,
) {
  const cleanCompany = company.trim();
  const atAr = cleanCompany ? ` لدى ${cleanCompany}` : "";
  const atEn = cleanCompany ? ` at ${cleanCompany}` : "";
  const toEn = cleanCompany ? `the ${cleanCompany} hiring team` : "Hiring Manager";
  const summary = profile.cvSummary.trim();
  const signature = [profile.name.trim(), ...contactLines(profile)].filter(Boolean);
  const parts: string[] = [];

  if (lang === "ar" || lang === "bilingual") {
    const lines = [
      "السلام عليكم،",
      "",
      `أتقدم لوظيفة ${role}${atAr}. أرحب بفرصة مناقشة كيف تتوافق خبرتي مع احتياجكم.`,
    ];
    if (summary) lines.push("", summary);
    lines.push("", "شكراً لوقتكم.", "", "مع التحية،", ...signature);
    parts.push(lines.join("\n"));
  }

  if (lang === "en" || lang === "bilingual") {
    const lines = [
      `Dear ${toEn},`,
      "",
      `I am writing to express my interest in the ${role} position${atEn}. I would welcome the opportunity to discuss how my background may fit your needs.`,
    ];
    if (summary && lang === "en") lines.push("", summary);
    lines.push("", "Thank you for your consideration.", "", "Best regards,", ...signature);
    parts.push(lines.join("\n"));
  }

  return parts.join("\n\n—\n\n");
}

export function followUpLetter(role: string, company: string, profile: LetterProfile, lang: LetterLang) {
  const cleanCompany = company.trim();
  const atAr = cleanCompany ? ` لدى ${cleanCompany}` : "";
  const atEn = cleanCompany ? ` at ${cleanCompany}` : "";
  const signature = [profile.name.trim(), profile.phone.trim()].filter(Boolean);
  const parts: string[] = [];

  if (lang === "ar" || lang === "bilingual") {
    parts.push(
      [
        "السلام عليكم،",
        "",
        `أتابع بخصوص اهتمامي بوظيفة ${role}${atAr}. أقدّر أي تحديث، وأرحب بمناقشة الدور.`,
        "",
        "مع التحية،",
        ...signature,
      ].join("\n"),
    );
  }

  if (lang === "en" || lang === "bilingual") {
    parts.push(
      [
        "Dear Hiring Team,",
        "",
        `I am following up regarding my interest in the ${role} role${atEn}. I would appreciate any update you can share.`,
        "",
        "Best regards,",
        ...signature,
      ].join("\n"),
    );
  }

  return parts.join("\n\n—\n\n");
}

export function gmailLink(to: string, subject: string, body: string) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to)}&su=${enc(subject)}&body=${enc(body)}`;
}

export function mailtoLink(to: string, subject: string, body: string) {
  return `mailto:${to}?subject=${enc(subject)}&body=${enc(body)}`;
}

export function outlookLink(to: string, subject: string, body: string) {
  return `https://outlook.office.com/mail/deeplink/compose?to=${enc(to)}&subject=${enc(subject)}&body=${enc(body)}`;
}

export function whatsappLink(phone: string, text: string) {
  const digits = phone.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}?text=${enc(text)}` : "";
}

export function linkedInPeopleLink(query: string) {
  return `https://www.linkedin.com/search/results/people/?keywords=${enc(query)}`;
}

const PROGRESSED: AppStatus[] = ["applied", "contacted", "interview", "offer", "rejected"];
const RESPONDED: AppStatus[] = ["contacted", "interview", "offer"];

export function dayStart(ts: number) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function pipelineInsights(
  apps: { status: AppStatus; updatedAt: number }[],
  goal: number,
) {
  const progressed = apps.filter((app) => PROGRESSED.includes(app.status));
  const today = dayStart(Date.now());
  const day = 86_400_000;
  const actedToday = progressed.filter((app) => dayStart(app.updatedAt) === today).length;
  const days = new Set(progressed.map((app) => dayStart(app.updatedAt)));
  let cursor = days.has(today) ? today : today - day;
  let streak = 0;
  if (days.has(cursor)) {
    while (days.has(cursor)) {
      streak += 1;
      cursor -= day;
    }
  }
  const responded = progressed.filter((app) => RESPONDED.includes(app.status)).length;
  const responseRate = progressed.length ? Math.round((responded / progressed.length) * 100) : 0;
  return {
    actedToday,
    goal: Math.max(1, goal),
    streak,
    responseRate,
    openCount: apps.filter((app) => app.status !== "rejected").length,
  };
}
