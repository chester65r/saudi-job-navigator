import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { cities, sources, statuses } from "./catalog.ts";
import { detectLang, translate, translateMessage } from "./i18n.ts";
import { ar } from "./messages-ar.ts";

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

it("keeps every placeholder in the Arabic text", () => {
  for (const [english, arabic] of Object.entries(ar)) {
    assert.deepEqual(placeholders(arabic), placeholders(english), english);
    assert.ok(arabic.trim(), english);
  }
});

it("covers catalog text that the interface looks up at run time", () => {
  const texts = [
    ...cities.map((city) => city.name),
    ...sources.map((source) => source.note),
    ...statuses.map((status) => status.label),
  ];
  for (const text of texts) assert.ok(Object.hasOwn(ar, text), `no Arabic text for "${text}"`);
});

it("covers errors returned by the AI, listing and connector functions", () => {
  for (const file of ["assist.ts", "live-jobs.ts", "connectors.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const [, message] of source.matchAll(/ok: false, error: "([^"]+)"/g)) {
      assert.ok(Object.hasOwn(ar, message), `${file}: no Arabic text for "${message}"`);
    }
  }
});

it("fills values and leaves unknown server text unchanged", () => {
  assert.equal(translate("en", "{n} verified", { n: 3 }), "3 verified");
  assert.equal(translate("ar", "{n} verified", { n: 3 }), "3 إعلان موثّق");
  assert.equal(translateMessage("ar", "Something new"), "Something new");
  assert.equal(translateMessage("ar", "toString"), "toString");
});

it("prefers the saved choice, then the browser language", () => {
  assert.equal(detectLang(null, "ar-SA"), "ar");
  assert.equal(detectLang("en", "ar-SA"), "en");
  assert.equal(detectLang("fr", "en-US"), "en");
  assert.equal(detectLang(null, undefined), "en");
});
