const JOB_BOARD_HOSTS = [
  "indeed.com",
  "linkedin.com",
  "bayt.com",
  "naukrigulf.com",
  "gulftalent.com",
  "tanqeeb.com",
  "jadarat.sa",
  "glassdoor.com",
  "naukri.com",
] as const;

function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host || host.length > 253 || !host.includes(".")) return false;
  const labels = host.split(".");
  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  ) && /^[a-z]/.test(labels[labels.length - 1]);
}

/** Parse a credential-free public HTTPS URL on the standard port. */
export function secureExternalUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:" ||
      !isPublicHostname(url.hostname) ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443")
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function safeExternalUrl(value: string, fallback = ""): string {
  return secureExternalUrl(value)?.href ?? secureExternalUrl(fallback)?.href ?? "";
}

/** Only known public job boards may be fetched or embedded by the app. */
export function isAllowedJobBoardUrl(value: string): boolean {
  const url = secureExternalUrl(value);
  if (!url) return false;
  const hostname = url.hostname.toLowerCase();
  return JOB_BOARD_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}
