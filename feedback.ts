// Feedback typed into the app, and the conversation around it. It all goes to files
// beside the undo journal, not the vault, so it causes no commits. See "Feedback from
// the app" in CLAUDE.md.
//
// Three append-only files in APP_DIR:
//   feedback.jsonl          what Michael wrote, and what the app filed about itself
//   feedback-replies.jsonl  what the agent answered, one row per reply
//   feedback-handled.jsonl  closed marker per thread, kept so a pass run by hand can close one
// A thread is a root entry plus every entry and reply that points at it. Its state is
// derived from the messages, never stored, so the files stay append-only.

import { appendFile, mkdir } from "node:fs/promises";
import { APP_DIR } from "./config";

export const FEEDBACK_MAX = 5000;
const CONTEXT_MAX = 300;

export interface FeedbackEntry {
  id: string; // ISO timestamp of when it arrived
  text: string;
  screen?: string; // the mode the app was in
  task?: string; // scan | backlog | library, when in a session
  item?: string; // the page or compass object on screen
  reply_to?: string; // a thread's root id: this entry continues that thread
  source?: "app"; // filed by the app about itself, never from a request body
}

export type ReplyKind = "shipped" | "declined" | "question" | "failed";
export const REPLY_KINDS: readonly ReplyKind[] = ["shipped", "declined", "question", "failed"];

export interface FeedbackReply {
  id: string;
  thread: string; // root entry id
  kind: ReplyKind;
  text: string;
}

export interface HandledRow {
  id: string;
  outcome: string;
}

export type ThreadState = "waiting" | "open" | "closed"; // waiting for you | for the agent | done
export interface ThreadMessage {
  id: string;
  from: "you" | "app" | "agent";
  kind?: ReplyKind;
  text: string;
  screen?: string;
  item?: string;
}
export interface Thread {
  id: string;
  state: ThreadState;
  from: "you" | "app";
  title: string;
  messages: ThreadMessage[];
  outcome?: string; // from the handled file, when a pass was run by hand
}

const short = (v: unknown) => (typeof v === "string" && v ? v.slice(0, CONTEXT_MAX) : undefined);

/** The fields worth keeping from a request body, or null if it has no usable text. */
export function parseFeedback(body: unknown): Omit<FeedbackEntry, "id" | "source"> | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.text !== "string") return null;
  const text = b.text.trim();
  if (!text || text.length > FEEDBACK_MAX) return null;
  return { text, screen: short(b.screen), task: short(b.task), item: short(b.item), reply_to: short(b.reply_to) };
}

async function appendRow(file: string, row: unknown, dir: string) {
  await mkdir(dir, { recursive: true });
  await appendFile(`${dir}/${file}`, JSON.stringify(row) + "\n");
}

export async function appendFeedback(fb: Omit<FeedbackEntry, "id">, dir = APP_DIR): Promise<FeedbackEntry> {
  const entry = { id: new Date().toISOString(), ...fb };
  await appendRow("feedback.jsonl", entry, dir);
  return entry;
}

export async function appendReply(r: Omit<FeedbackReply, "id">, dir = APP_DIR): Promise<FeedbackReply> {
  const reply = { id: new Date().toISOString(), ...r };
  await appendRow("feedback-replies.jsonl", reply, dir);
  return reply;
}

export async function appendHandled(row: HandledRow, dir = APP_DIR): Promise<void> {
  await appendRow("feedback-handled.jsonl", row, dir);
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const f = Bun.file(path);
  if (!(await f.exists())) return [];
  const out: T[] = [];
  for (const line of (await f.text()).split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // a half-written line is skipped, never fatal
    }
  }
  return out;
}

/** Pure: threads from the three files' rows. Waiting-for-you first, then newest activity. */
export function threads(entries: FeedbackEntry[], replies: FeedbackReply[], handled: HandledRow[]): Thread[] {
  const closedBy = new Map(handled.map((h) => [h.id, h.outcome]));
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const out = entries
    .filter((e) => !e.reply_to)
    .map((root): Thread => {
      const messages: ThreadMessage[] = [
        { id: root.id, from: root.source === "app" ? "app" : "you", text: root.text, screen: root.screen, item: root.item },
        ...entries.filter((e) => e.reply_to === root.id).map((e): ThreadMessage => ({ id: e.id, from: "you", text: e.text })),
        ...replies.filter((r) => r.thread === root.id).map((r): ThreadMessage => ({ id: r.id, from: "agent", kind: r.kind, text: r.text })),
      ].sort(byId);
      const last = messages[messages.length - 1];
      const state: ThreadState =
        last.from === "agent"
          ? last.kind === "question" || last.kind === "failed"
            ? "waiting"
            : "closed"
          : messages.length === 1 && closedBy.has(root.id)
            ? "closed"
            : "open";
      return { id: root.id, state, from: messages[0].from as "you" | "app", title: root.text.split("\n")[0].slice(0, 120), messages, outcome: closedBy.get(root.id) };
    });
  const rank: Record<ThreadState, number> = { waiting: 0, open: 1, closed: 2 };
  const lastId = (t: Thread) => t.messages[t.messages.length - 1].id;
  return out.sort((a, b) => rank[a.state] - rank[b.state] || (lastId(a) < lastId(b) ? 1 : lastId(a) > lastId(b) ? -1 : 0));
}

export async function loadThreads(dir = APP_DIR): Promise<Thread[]> {
  const [entries, replies, handled] = await Promise.all([
    readJsonl<FeedbackEntry>(`${dir}/feedback.jsonl`),
    readJsonl<FeedbackReply>(`${dir}/feedback-replies.jsonl`),
    readJsonl<HandledRow>(`${dir}/feedback-handled.jsonl`),
  ]);
  return threads(entries, replies, handled);
}

/**
 * The app filing a problem about itself, as a thread the agent will pick up. The same
 * text is not filed again while a thread with it is still open or waiting, so a failure
 * that repeats on every home load makes one thread, not one per load.
 */
export async function reportAppProblem(text: string, dir = APP_DIR): Promise<boolean> {
  const t = text.trim().slice(0, FEEDBACK_MAX);
  if (!t) return false;
  const existing = await loadThreads(dir);
  if (existing.some((th) => th.from === "app" && th.state !== "closed" && th.messages[0].text === t)) return false;
  await appendFeedback({ text: t, source: "app", screen: "server" }, dir);
  return true;
}
