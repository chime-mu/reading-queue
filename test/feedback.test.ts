import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendFeedback, parseFeedback, FEEDBACK_MAX, threads, loadThreads, appendReply, reportAppProblem, type FeedbackEntry, type ReplyKind } from "../feedback";

describe("parseFeedback", () => {
  test("trims the text and keeps the context", () => {
    expect(parseFeedback({ text: "  too small ", screen: "card", task: "scan", item: "A Page" })).toEqual({
      text: "too small",
      screen: "card",
      task: "scan",
      item: "A Page",
    });
  });

  test("refuses missing, empty, non-string and oversized text", () => {
    for (const b of [null, {}, { text: "" }, { text: "   " }, { text: 7 }, { text: "x".repeat(FEEDBACK_MAX + 1) }]) {
      expect(parseFeedback(b)).toBeNull();
    }
  });

  test("drops anything else, and context that is not a string", () => {
    const fb = parseFeedback({ text: "t", screen: { a: 1 }, extra: "no", id: "forged" })!;
    expect(fb.screen).toBeUndefined();
    expect(Object.keys(fb)).not.toContain("extra");
    expect(Object.keys(fb)).not.toContain("id");
  });

  test("caps the context length", () => {
    expect(parseFeedback({ text: "t", item: "x".repeat(1000) })!.item!.length).toBe(300);
  });
});

describe("appendFeedback", () => {
  test("appends one parseable line per entry, creating the folder", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "rq-fb-")), "new");
    await appendFeedback({ text: 'line one\nwith "quotes"', screen: "home" }, dir);
    await appendFeedback({ text: "second" }, dir);
    const lines = (await Bun.file(`${dir}/feedback.jsonl`).text()).trim().split("\n");
    expect(lines.length).toBe(2);
    const first = JSON.parse(lines[0]);
    expect(first.text).toBe('line one\nwith "quotes"');
    expect(first.screen).toBe("home");
    expect(new Date(first.id).getTime()).not.toBeNaN();
  });
});

describe("threads", () => {
  const e = (id: string, text: string, extra: Partial<FeedbackEntry> = {}): FeedbackEntry => ({ id, text, ...extra });

  test("a new note is open; a hand-closed note is closed; a reply reopens it", () => {
    const root = e("2026-01-01T10:00:00.000Z", "A note\nwith detail");
    expect(threads([root], [], [])[0]).toMatchObject({ state: "open", title: "A note", from: "you" });
    expect(threads([root], [], [{ id: root.id, outcome: "done" }])[0].state).toBe("closed");
    const again = e("2026-01-03T10:00:00.000Z", "not quite", { reply_to: root.id });
    expect(threads([root, again], [], [{ id: root.id, outcome: "done" }])[0].state).toBe("open");
  });

  test("agent replies: question and failed wait for you, shipped and declined close", () => {
    const root = e("2026-01-01T10:00:00.000Z", "x");
    const r = (kind: ReplyKind) => [{ id: "2026-01-01T11:00:00.000Z", thread: root.id, kind, text: "..." }];
    expect(threads([root], r("question"), [])[0].state).toBe("waiting");
    expect(threads([root], r("failed"), [])[0].state).toBe("waiting");
    expect(threads([root], r("shipped"), [])[0].state).toBe("closed");
    expect(threads([root], r("declined"), [])[0].state).toBe("closed");
    const answer = e("2026-01-01T12:00:00.000Z", "yes", { reply_to: root.id });
    const t = threads([root, answer], r("question"), [])[0];
    expect(t.state).toBe("open");
    expect(t.messages.map((m) => m.from)).toEqual(["you", "agent", "you"]);
  });

  test("waiting first, then open, then closed; newest activity first within", () => {
    const a = e("2026-01-01T10:00:00.000Z", "a");
    const b = e("2026-01-02T10:00:00.000Z", "b");
    const c = e("2026-01-03T10:00:00.000Z", "c");
    const ts = threads([a, b, c], [{ id: "2026-01-04T10:00:00.000Z", thread: a.id, kind: "question", text: "?" }], [{ id: b.id, outcome: "x" }]);
    expect(ts.map((t) => [t.title, t.state])).toEqual([
      ["a", "waiting"],
      ["c", "open"],
      ["b", "closed"],
    ]);
  });

  test("parseFeedback keeps reply_to and never a source", () => {
    const fb = parseFeedback({ text: "t", reply_to: "2026-01-01T10:00:00.000Z", source: "app" })!;
    expect(fb.reply_to).toBe("2026-01-01T10:00:00.000Z");
    expect((fb as Record<string, unknown>).source).toBeUndefined();
  });
});

describe("reportAppProblem", () => {
  test("files once while the thread is open, again after it is closed", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "rq-fb-")), "s");
    expect(await reportAppProblem("pull failed: example", dir)).toBe(true);
    expect(await reportAppProblem("pull failed: example", dir)).toBe(false);
    const [t] = await loadThreads(dir);
    expect(t.from).toBe("app");
    await appendReply({ thread: t.id, kind: "shipped", text: "fixed" }, dir);
    expect(await reportAppProblem("pull failed: example", dir)).toBe(true);
    expect((await loadThreads(dir)).length).toBe(2);
  });
});
