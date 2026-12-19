import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createNativeDesignReport,
  parseCssTheme,
  parseNativeColors,
} from "./check-native-design.mjs";

const fonts = [
  "barlow_regular", "barlow_medium", "barlow_semibold", "barlow_bold",
  "ibm_plex_sans_arabic_regular", "ibm_plex_sans_arabic_medium",
  "ibm_plex_sans_arabic_semibold", "ibm_plex_sans_arabic_bold",
];

function fixture() {
  const themes = {
    light: { bg: "#FAFAFA", surface: "#FFFFFF", "surface-2": "#F0F0F0", fg: "#000000", muted: "#555555", primary: "#000000", "on-primary": "#FAFAFA", gold: "#3860BE", "on-gold": "#FAFAFA", danger: "#B42318", border: "#D8D8D8" },
    dark: { bg: "#000000", surface: "#121212", "surface-2": "#1A1A1A", fg: "#F0F0FA", muted: "#9A9AA2", primary: "#F0F0FA", "on-primary": "#000000", gold: "#3860BE", "on-gold": "#F0F0FA", danger: "#E07068", border: "#262626" },
  };
  const names = { bg: "Background", surface: "Surface", "surface-2": "SurfaceVariant", fg: "Foreground", muted: "Muted", primary: "Primary", "on-primary": "OnPrimary", gold: "Accent", "on-gold": "OnAccent", danger: "Error", border: "Border" };
  const css = Object.entries(themes).map(([theme, values]) =>
    `[data-theme="${theme}"] {\n${Object.entries(values).map(([key, value]) => `--${key}: ${value};`).join("\n")}\n}`,
  ).join("\n");
  const colorKt = Object.entries(themes).flatMap(([theme, values]) =>
    Object.entries(values).map(([key, value]) =>
      `val Dawam${theme === "light" ? "Light" : "Dark"}${names[key]} = Color(0xFF${value.slice(1)})`,
    ),
  ).join("\n");
  const mappings = { primary: "Primary", onPrimary: "OnPrimary", background: "Background", onBackground: "Foreground", surface: "Surface", onSurface: "Foreground", surfaceVariant: "SurfaceVariant", onSurfaceVariant: "Muted", tertiary: "Accent", onTertiary: "OnAccent", outline: "Border", error: "Error" };
  const themeKt = ["Light", "Dark"].flatMap((mode) =>
    Object.entries(mappings).map(([role, token]) => `${role} = Dawam${mode}${token}`),
  ).concat(["small", "medium", "large", "extraLarge"].map((shape) => `${shape} = RoundedCornerShape(0.dp)`)).join("\n");
  return {
    css,
    colorKt,
    themeKt,
    typeKt: fonts.map((font) => `Font(R.font.${font})`).join("\n"),
    fontFiles: fonts.map((font) => `${font}.ttf`),
    licenses: ["Barlow-OFL.txt", "IBMPlexSansArabic-OFL.txt"],
  };
}

test("extracts web theme variables and native colors", () => {
  const value = fixture();
  assert.equal(parseCssTheme(value.css, "light").gold, "#3860BE");
  assert.equal(parseNativeColors(value.colorKt).Dark.Surface, "#121212");
});

test("accepts matching web and native design contracts", () => {
  const report = createNativeDesignReport(fixture());
  assert.equal(report.ok, true, report.errors.join("\n"));
  assert.deepEqual(report.counts, { light: 11, dark: 11 });
  assert.equal(report.bundledFonts, 8);
});

test("rejects an accent that drifts between web and native", () => {
  const value = fixture();
  value.colorKt = value.colorKt.replace("val DawamLightAccent = Color(0xFF3860BE)", "val DawamLightAccent = Color(0xFFE2B23B)");
  const report = createNativeDesignReport(value);
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /light gold differs/);
});

test("rejects missing font licenses and non-square shapes", () => {
  const value = fixture();
  value.licenses = [];
  value.themeKt = value.themeKt.replace("medium = RoundedCornerShape(0.dp)", "medium = RoundedCornerShape(16.dp)");
  const report = createNativeDesignReport(value);
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /Font license is missing/);
  assert.match(report.errors.join(" "), /medium shape must be square/);
});

test("external browser intents are package-pinned and carry no private copy actions", () => {
  const source = readFileSync(
    new URL("../app/src/main/java/com/example/ui/ExternalActions.kt", import.meta.url),
    "utf8",
  );
  assert.match(source, /val browserPackage = CustomTabsClient\.getPackageName\(context, null\)/);
  assert.match(source, /customTabsIntent\.intent\.setPackage\(browserPackage\)/);
  for (const forbidden of [
    "PendingIntent",
    "setActionButton",
    "addMenuItem",
    "coverLetterToAttach",
    "userProfile",
    "EXTRA_COPY_TEXT",
  ]) {
    assert.ok(!source.includes(forbidden), `ExternalActions.kt must not contain ${forbidden}`);
  }
  const manifest = readFileSync(
    new URL("../app/src/main/AndroidManifest.xml", import.meta.url),
    "utf8",
  );
  assert.ok(!manifest.includes("CopyCoverLetterReceiver"));
});
