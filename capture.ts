// Links captured through the app: the share-sheet Shortcut and the browser bookmarklet
// POST them here. They land as `YYYY-MM-DD HH.mm <url>` lines in one file per device under
// APP_DIR/captures/, the same format as the old iCloud capture files, and the processor on
// the Mac pulls them with GET /api/captures. Nothing here touches the vault.

import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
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

/** Requests with an Origin come from a browser page and must carry the key. Requests without
 *  one (the Shortcut, curl) cannot come from a web page; guard.ts already checked the host. */
export function captureAllowed(req: Request, body: unknown, key: string): boolean {
  if (req.headers.get("origin") === null) return true;
  const k = (body as Record<string, unknown> | null)?.key;
  return typeof k === "string" && k === key;
}
