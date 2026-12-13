// Links captured through the app: the share-sheet Shortcut and the browser bookmarklet
// POST them here. They land as `YYYY-MM-DD HH.mm <url>` lines in one file per device under
// APP_DIR/captures/, the same format as the old iCloud capture files, and the processor on
// the Mac pulls them with GET /api/captures. Nothing here touches the vault.

import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { APP_DIR } from "./config";
import { parseCaptureFile, type Capture } from "./process";

const URL_MAX = 2000;
const MAX_URLS = 20;

export interface CaptureRequest {
  urls: string[];
  device: string;
}

/** Device names become file names: keep letters, digits, space, dash, underscore. */
export function cleanDevice(v: unknown): string {
  const d = typeof v === "string" ? v.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 40) : "";
  return d || "app";
}

/** `url` may hold several links (a Shortcut joins a list with newlines). Only http(s). */
export function parseCapture(body: unknown): CaptureRequest | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.url !== "string") return null;
  const urls = [...new Set(b.url.split(/\s+/).filter((u) => /^https?:\/\/\S+$/.test(u) && u.length <= URL_MAX))];
  if (!urls.length || urls.length > MAX_URLS) return null;
  return { urls, device: cleanDevice(b.device) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local time, like the Shortcut wrote it (the container runs with TZ=Europe/Copenhagen). */
export function stamp(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}

export async function appendCapture(c: CaptureRequest, dir = `${APP_DIR}/captures`, now = new Date()): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const lines = c.urls.map((u) => `${stamp(now)} ${u}`);
  await appendFile(`${dir}/capture-${c.device}.txt`, lines.join("\n") + "\n");
  return lines;
}

/** Every capture the app holds, origin `app:<device>`. A missing folder means none yet. */
export async function readAppCaptures(dir = `${APP_DIR}/captures`): Promise<Capture[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: Capture[] = [];
  for (const n of names.filter((n) => /^capture-.*\.txt$/.test(n)).sort()) {
    const device = n.replace(/^capture-/, "").replace(/\.txt$/, "");
    for (const c of parseCaptureFile(await readFile(`${dir}/${n}`, "utf8"), device)) out.push({ ...c, origin: `app:${device}` });
  }
  return out;
}

/** The bookmarklet runs on other sites, so its save goes through the app's own /capture page.
 *  A web page could open that page too; the key in the bookmarklet is what tells them apart.
 *  It is made on first use and kept in APP_DIR, never in the repo. */
export async function captureKey(dir = APP_DIR): Promise<string> {
  const f = `${dir}/capture-key`;
  try {
    const k = (await readFile(f, "utf8")).trim();
    if (k) return k;
  } catch {}
  await mkdir(dir, { recursive: true });
  const k = randomBytes(16).toString("hex");
  await writeFile(f, k + "\n", { mode: 0o600 });
  return k;
}

export function keyMatches(body: unknown, key: string): boolean {
  const k = (body as Record<string, unknown> | null)?.key;
  if (typeof k !== "string" || !key) return false;
  const a = Buffer.from(k), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** On the mesh: requests with an Origin come from a browser page and must carry the key.
 *  Requests without one (curl, an old Shortcut) cannot come from a web page; guard.ts already
 *  checked the host. */
export function captureAllowed(req: Request, body: unknown, key: string): boolean {
  if (req.headers.get("origin") === null) return true;
  return keyMatches(body, key);
}

export const PUBLIC_BODY_MAX = 16 * 1024;

/** `message` is what the Shortcut shows as its notification, success or not. */
const fail = (error: string, status: number) => Response.json({ error, message: `Not saved: ${error}` }, { status });

export async function saveCapture(body: unknown, dir?: string): Promise<Response> {
  const c = parseCapture(body);
  if (!c) return fail("no http(s) link in what was shared", 400);
  const lines = await appendCapture(c, dir);
  const message = c.urls.length === 1 ? `Saved ${c.urls[0]}` : `Saved ${c.urls.length} links`;
  return Response.json({ ok: true, saved: c.urls.length, lines, message });
}

export async function readJsonCapped(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > PUBLIC_BODY_MAX) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The public (internet-facing, via Caddy) listener. It knows exactly two things: the capture
 *  page and POST api/capture, and the POST always needs the key, whoever sends it. Paths are
 *  matched on their tail so Caddy may mount it under any prefix. Nothing else of the app (no
 *  library, no captures list, no key) is reachable here. */
export function publicCaptureHandler(opts: { key: () => Promise<string>; page: string; dir?: string }) {
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && /\/capture$/.test(path)) {
      return new Response(Bun.file(opts.page), {
        headers: { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer", "cache-control": "no-store" },
      });
    }
    if (req.method === "POST" && /\/api\/capture$/.test(path)) {
      const body = await readJsonCapped(req);
      if (!keyMatches(body, await opts.key())) return fail("wrong or missing key", 403);
      return saveCapture(body, opts.dir);
    }
    return new Response("not found", { status: 404 });
  };
}
