// The orchestrator's view of the feedback threads. Runs on the host with
// READING_APP_DIR pointing at the state folder (agent/bin/run sets it).
//
//   bun agent/threads.ts open                      threads waiting for the agent, as JSON
//   bun agent/threads.ts render                    the same, as THREADS.md for the session
//   bun agent/threads.ts finish RESULT.json IDS    record the session's replies; any id in
//                                                  IDS (JSON array) it did not answer gets a
//                                                  "failed" reply so it waits for Michael
//                                                  instead of being retried every hour

import { loadThreads, appendReply, appendHandled, REPLY_KINDS, type ReplyKind, type Thread } from "../feedback";

const [cmd, ...args] = process.argv.slice(2);

function render(ts: Thread[]): string {
  const who = { you: "Michael", app: "the app", agent: "you (the agent)" };
  return ts
    .map(
      (t) =>
        `## Thread ${t.id}\n` +
        t.messages
          .map((m) => {
            const where = m.screen ? ` on screen "${m.screen}"${m.item ? `, item "${m.item}"` : ""}` : "";
            const kind = m.kind ? ` [${m.kind}]` : "";
            return `### ${who[m.from]}${kind} · ${m.id}${where}\n\n${m.text}\n`;
          })
          .join("\n"),
    )
    .join("\n");
}

const open = (await loadThreads()).filter((t) => t.state === "open");

if (cmd === "open") {
  console.log(JSON.stringify(open.map((t) => ({ id: t.id, from: t.from, title: t.title }))));
} else if (cmd === "render") {
  console.log(
    `# Feedback threads waiting for you\n\nThe id after "Thread" is what RESULT.json must use.\n\n${render(open)}`,
  );
} else if (cmd === "finish") {
  const [resultPath, idsPath] = args;
  const ids: string[] = JSON.parse(await Bun.file(idsPath).text());
  let result: { threads?: { id: string; kind: string; text: string }[]; summary?: string } = {};
  try {
    result = JSON.parse(await Bun.file(resultPath).text());
  } catch {
    result = {};
  }
  const answered = new Set<string>();
  for (const r of result.threads ?? []) {
    if (!ids.includes(r.id) || answered.has(r.id)) continue;
    const kind = (REPLY_KINDS as readonly string[]).includes(r.kind) ? (r.kind as ReplyKind) : "failed";
    const text = typeof r.text === "string" && r.text.trim() ? r.text.trim() : "(the agent left no message)";
    await appendReply({ thread: r.id, kind, text });
    if (kind === "shipped" || kind === "declined") await appendHandled({ id: r.id, outcome: `${kind} by the feedback agent` });
    answered.add(r.id);
  }
  for (const id of ids) {
    if (answered.has(id)) continue;
    await appendReply({ thread: id, kind: "failed", text: "The agent's run ended without an answer to this one. Reply to hand it back." });
  }
  console.log(`replies: ${answered.size} answered, ${ids.length - answered.size} unanswered`);
} else {
  console.error("usage: threads.ts open | render | finish RESULT.json IDS.json");
  process.exit(2);
}
