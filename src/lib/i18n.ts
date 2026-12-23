import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ar, type MessageKey } from "./messages-ar.ts";

export type Lang = "en" | "ar";
export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

// A device preference with no account data, so the sign-in screen can use it too.
const STORAGE_KEY = "dawam.lang";
const listeners = new Set<() => void>();
let current: Lang | null = null;

export function detectLang(stored: string | null, browserLanguage: string | undefined): Lang {
  if (stored === "ar" || stored === "en") return stored;
  return browserLanguage?.toLowerCase().startsWith("ar") ? "ar" : "en";
}

function getLang(): Lang {
  if (current) return current;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; fall back to the browser language.
  }
  current = detectLang(stored, navigator.language);
  return current;
}

export function setLang(lang: Lang): void {
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // The choice still applies until this page closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function translate(
  lang: Lang,
  key: MessageKey,
  values: Record<string, string | number> = {},
): string {
  const text: string = lang === "ar" ? ar[key] : key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}

/** Translate a server message when it is a known one; otherwise show it as sent. */
export function translateMessage(lang: Lang, message: string): string {
  return Object.hasOwn(ar, message) ? translate(lang, message as MessageKey) : message;
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, () => "en");
}

export function useT(): Translate {
  const lang = useLang();
  return useCallback((key, values) => translate(lang, key, values), [lang]);
}

/** Keep the document's language and direction in step with the chosen one. */
export function useDocumentLang(): void {
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [lang]);
}
