import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendCapture, captureAllowed, captureKey, cleanDevice, parseCapture, readAppCaptures, stamp } from "../capture";
import { fetchAppCaptures } from "../process";

const tmp = () => mkdtemp(join(tmpdir(), "rq-cap-"));

describe("parseCapture", () => {
  test("takes one or several http(s) links, deduplicated", () => {
    expect(parseCapture({ url: "https://example.com/a", device: "Phone" })).toEqual({ urls: ["https://example.com/a"], device: "Phone" });
    expect(parseCapture({ url: "https://example.com/a\nhttps://example.com/b https://example.com/a" })!.urls).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  test("drops non-links and refuses a body with none", () => {
    expect(parseCapture({ url: "see https://example.com/a" })!.urls).toEqual(["https://example.com/a"]);
    for (const b of [null, {}, { url: 7 }, { url: "" }, { url: "javascript:alert(1)" }, { url: "ftp://x" }]) expect(parseCapture(b)).toBeNull();
  });

  test("device names cannot leave the folder", () => {
    expect(cleanDevice("../../etc/passwd")).toBe("etcpasswd");
    expect(cleanDevice("Ana’s iPhone")).toBe("Anas iPhone");
    expect(cleanDevice(undefined)).toBe("app");
    expect(cleanDevice("/..")).toBe("app");
  });
});

describe("capture files", () => {
  test("lines are in the Shortcut's format and read back as app captures", async () => {
    const dir = join(await tmp(), "captures");
    const at = new Date(2026, 0, 2, 3, 4);
    expect(stamp(at)).toBe("2026-01-02 03.04");
    await appendCapture({ urls: ["https://example.com/a"], device: "Phone" }, dir, at);
    await appendCapture({ urls: ["https://example.com/b", "https://example.com/c"], device: "browser" }, dir, at);
    expect(await Bun.file(`${dir}/capture-Phone.txt`).text()).toBe("2026-01-02 03.04 https://example.com/a\n");
    const all = await readAppCaptures(dir);
    expect(all.map((c) => `${c.origin} ${c.url}`)).toEqual([
      "app:Phone https://example.com/a",
      "app:browser https://example.com/b",
      "app:browser https://example.com/c",
    ]);
  });

  test("no folder yet means no captures", async () => {
    expect(await readAppCaptures(join(await tmp(), "none"))).toEqual([]);
  });
});

describe("captureAllowed", () => {
  const req = (origin?: string) => new Request("http://reading.mesh.example/api/capture", { method: "POST", headers: origin ? { origin } : {} });

  test("no Origin (Shortcut, curl) needs no key", () => {
    expect(captureAllowed(req(), {}, "k1")).toBe(true);
  });

  test("a browser page needs the key", () => {
    expect(captureAllowed(req("http://reading.mesh.example"), { key: "k1" }, "k1")).toBe(true);
    expect(captureAllowed(req("http://reading.mesh.example"), { key: "nope" }, "k1")).toBe(false);
    expect(captureAllowed(req("http://reading.mesh.example"), {}, "k1")).toBe(false);
    expect(captureAllowed(req("http://reading.mesh.example"), null, "k1")).toBe(false);
  });

  test("the key is made once and kept", async () => {
    const dir = await tmp();
    const k = await captureKey(dir);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(await captureKey(dir)).toBe(k);
  });
});

describe("fetchAppCaptures", () => {
  const answer = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as unknown as typeof fetch;

  test("unset URL is not used", async () => {
    expect(await fetchAppCaptures("", answer({ captures: [] }))).toEqual([]);
  });

  test("keeps well-formed captures only", async () => {
    const good = { date: "2026-01-02", time: "03.04", url: "https://example.com/a", origin: "app:Phone" };
    const got = await fetchAppCaptures("http://reading.mesh.example:4321/", answer({ captures: [good, { ...good, url: "x" }, null] }));
    expect(got).toEqual([good]);
  });

  test("an app that does not answer fails loudly instead of returning 0", async () => {
    const down = (async () => { throw new Error("connect refused"); }) as unknown as typeof fetch;
    await expect(fetchAppCaptures("http://reading.mesh.example:4321", down)).rejects.toThrow(/cannot reach the reading app/);
    await expect(fetchAppCaptures("http://reading.mesh.example:4321", answer({}, 500))).rejects.toThrow(/answered 500/);
  });
});
