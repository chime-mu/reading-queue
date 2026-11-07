// The stylesheet is not exercised by the headless UI walk, so this pins what the
// markup in app.js relies on: a rule for every class the views emit, the key bar
// states, and the phone layout. Made-up names only; nothing here reads data.
import { describe, expect, test } from "bun:test";

const css = await Bun.file(new URL("../public/style.css", import.meta.url)).text();
const js = await Bun.file(new URL("../public/app.js", import.meta.url)).text();
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
const hasRule = (cls: string) => new RegExp(`\\.${cls.replace(/[-]/g, "\\-")}(?![\\w-])`).test(rules);

describe("stylesheet", () => {
  test("braces balance", () => {
    expect((rules.match(/{/g) ?? []).length).toBe((rules.match(/}/g) ?? []).length);
  });

  test("every static class the views emit has a rule", () => {
    const emitted = new Set<string>();
    for (const m of js.matchAll(/class="([^"$]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) emitted.add(c);
    expect(emitted.size).toBeGreaterThan(30);
    const missing = [...emitted].filter((c) => !hasRule(c));
    expect(missing).toEqual([]);
  });

  test("the key bar's computed classes are styled: primary, minor, and the phone variant", () => {
    for (const cls of ["keybtn.primary", "keybtn.minor", "pick li.sel", "chip.on", "due.dim", "banner.warn", "msg.agent"]) {
      expect(rules).toContain(`.${cls}`);
    }
    // on a phone: keycaps hidden, the bar opaque, the page padded by the measured bar height
    const phone = rules.slice(rules.indexOf("@media (hover: none)"));
    expect(phone).toMatch(/kbd[^{]*{\s*display:\s*none/);
    expect(phone).toContain("var(--barh)");
    expect(rules).toContain("--barh:");
  });

  test("inputs stay 16px on a phone so iOS does not zoom into them", () => {
    for (const m of rules.matchAll(/(\.libsearch|\.prompt input, \.prompt textarea) {([^}]*)}/g)) {
      expect(m[2]).toMatch(/font: 1rem/);
    }
  });
});
