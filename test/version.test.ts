// The browser's version is the content of the files it loads; the page is
// stamped so a reload fetches the current ones.

import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { assetVersion, stampVersion } from "../version";

describe("assetVersion", () => {
  test("follows the content of the files, not the time", async () => {
    const dir = await mkdtemp(`${tmpdir()}/rq-version-`);
    await writeFile(`${dir}/a.js`, "let x = 1;");
    await writeFile(`${dir}/b.css`, "body {}");
    const first = await assetVersion(dir, ["a.js", "b.css"]);
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect(await assetVersion(dir, ["a.js", "b.css"])).toBe(first);
    await writeFile(`${dir}/b.css`, "body { color: red }");
    expect(await assetVersion(dir, ["a.js", "b.css"])).not.toBe(first);
  });
});

describe("stampVersion", () => {
  const page = `<link rel="stylesheet" href="/style.css" />\n<script type="module" src="/app.js"></script>\n<a href="/other">x</a>`;

  test("adds the version to local scripts and stylesheets only", () => {
    const out = stampVersion(page, "abc123");
    expect(out).toContain('href="/style.css?v=abc123"');
    expect(out).toContain('src="/app.js?v=abc123"');
    expect(out).toContain('href="/other"');
  });

  test("leaves the page alone without a version", () => {
    expect(stampVersion(page, "")).toBe(page);
  });

  test("stamps the real page", async () => {
    const html = await Bun.file(`${import.meta.dir}/../public/index.html`).text();
    const out = stampVersion(html, "v1");
    expect(out).toContain('src="/app.js?v=v1"');
    expect(out).toContain('href="/style.css?v=v1"');
  });
});
