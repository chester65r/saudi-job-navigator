#!/usr/bin/env node
/** Verify that the native Dawam theme still matches the web design tokens. */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN_NAMES = {
  bg: "Background",
  surface: "Surface",
  "surface-2": "SurfaceVariant",
  fg: "Foreground",
  muted: "Muted",
  primary: "Primary",
  "on-primary": "OnPrimary",
  gold: "Accent",
  "on-gold": "OnAccent",
  danger: "Error",
  border: "Border",
};

export function parseCssTheme(css, theme) {
  const selector = `[data-theme="${theme}"]`;
  const start = css.indexOf(selector);
  if (start < 0) return {};
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  if (open < 0 || close < 0) return {};
  const variables = {};
  for (const match of css.slice(open + 1, close).matchAll(
    /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g,
  )) {
    variables[match[1]] = match[2].toUpperCase();
  }
  return variables;
}

export function parseNativeColors(kotlin) {
  const colors = { Light: {}, Dark: {} };
  for (const match of kotlin.matchAll(
    /val\s+Dawam(Light|Dark)([A-Za-z0-9]+)\s*=\s*Color\(0xFF([0-9a-fA-F]{6})\)/g,
  )) {
    colors[match[1]][match[2]] = `#${match[3].toUpperCase()}`;
  }
  return colors;
}

export function createNativeDesignReport({ css, colorKt, themeKt, typeKt, fontFiles, licenses }) {
  const errors = [];
  const nativeColors = parseNativeColors(colorKt);
  const counts = {};
  for (const [theme, mode] of [["light", "Light"], ["dark", "Dark"]]) {
    const web = parseCssTheme(css, theme);
    counts[theme] = Object.keys(web).length;
    for (const [cssName, nativeName] of Object.entries(TOKEN_NAMES)) {
      if (!web[cssName]) {
        errors.push(`Web ${theme} token --${cssName} is missing.`);
      } else if (nativeColors[mode][nativeName] !== web[cssName]) {
        errors.push(
          `${theme} ${cssName} differs: web ${web[cssName]}, native ${nativeColors[mode][nativeName] ?? "missing"}.`,
        );
      }
    }
    const expectedMappings = {
      primary: "Primary",
      onPrimary: "OnPrimary",
      background: "Background",
      onBackground: "Foreground",
      surface: "Surface",
      onSurface: "Foreground",
      surfaceVariant: "SurfaceVariant",
      onSurfaceVariant: "Muted",
      tertiary: "Accent",
      onTertiary: "OnAccent",
      outline: "Border",
      error: "Error",
    };
    for (const [role, token] of Object.entries(expectedMappings)) {
      const expected = `${role} = Dawam${mode}${token}`;
      if (!themeKt.includes(expected)) errors.push(`Native theme mapping is missing: ${expected}.`);
    }
  }
  for (const shape of ["small", "medium", "large", "extraLarge"]) {
    if (!themeKt.includes(`${shape} = RoundedCornerShape(0.dp)`)) {
      errors.push(`Dawam ${shape} shape must be square.`);
    }
  }

  const expectedFonts = [
    "barlow_regular", "barlow_medium", "barlow_semibold", "barlow_bold",
    "ibm_plex_sans_arabic_regular", "ibm_plex_sans_arabic_medium",
    "ibm_plex_sans_arabic_semibold", "ibm_plex_sans_arabic_bold",
  ];
  for (const font of expectedFonts) {
    if (!typeKt.includes(`R.font.${font}`)) errors.push(`Typography does not reference ${font}.`);
    if (!fontFiles.includes(`${font}.ttf`)) errors.push(`Bundled font is missing: ${font}.ttf.`);
  }
  for (const license of ["Barlow-OFL.txt", "IBMPlexSansArabic-OFL.txt"]) {
    if (!licenses.includes(license)) errors.push(`Font license is missing: ${license}.`);
  }
  return { ok: errors.length === 0, counts, bundledFonts: expectedFonts.length, errors };
}

function main() {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const fontDir = resolve(root, "app/src/main/res/font");
  const licenseDir = resolve(root, "app/src/main/assets/licenses");
  const report = createNativeDesignReport({
    css: readFileSync(resolve(root, "src/styles.css"), "utf8"),
    colorKt: readFileSync(resolve(root, "app/src/main/java/com/example/ui/theme/Color.kt"), "utf8"),
    themeKt: readFileSync(resolve(root, "app/src/main/java/com/example/ui/theme/Theme.kt"), "utf8"),
    typeKt: readFileSync(resolve(root, "app/src/main/java/com/example/ui/theme/Type.kt"), "utf8"),
    fontFiles: readdirSync(fontDir),
    licenses: readdirSync(licenseDir),
  });
  const output = `${JSON.stringify(report)}\n`;
  if (report.ok) process.stdout.write(output);
  else process.stderr.write(output);
  if (!report.ok) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
