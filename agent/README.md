# The feedback agent

Hourly, unattended: picks up the feedback threads that wait for an answer, works them in a
sandboxed Claude Code session, and answers in the app. Modelled on the pattern where an agent
reads every report, ships small fixes straight to production, and replies in the same place
the report was made. There is one user, so there is no review step; the tests are the gate.

## Flow

1. Feedback is written in the app (`!`), or filed by the app about itself (a failed pull, a
   quarantined file, a request that threw). Each note is the root of a thread.
2. `bin/run` (systemd user timer, hourly) asks `threads.ts` for threads in state *open*: the last
   message is the user's, and nothing has answered it. No open threads, no session, no log.
3. It cuts a worktree on branch `agent/feedback` at main's HEAD under `.data/agent/work`, renders
   the threads to `THREADS.md`, and runs `claude -p` there with `prompts/feedback.md`. The session
   has a curated `$HOME` (Claude login and git identity only) and a `PreToolUse` hook that blocks
   `git push`, docker, the state folder, the vault, and edits to `agent/`, `deploy/` and `CLAUDE.md`.
4. The session answers every thread in `RESULT.json` with one of:
   - **shipped**: it committed a change to the app.
   - **declined**: it will not change it, and says why.
   - **question**: it needs a decision from the user first.
   - **failed**: it could not do it.
5. The orchestrator, outside the sandbox: if anything was shipped, runs `bun test` again,
   fast-forwards main, and rebuilds the container with `docker compose up -d --build`. If any step
   fails, the shipped threads are reported as failed and the commits are discarded (except after a
   failed rebuild, where they are already on main and the reply says so).
6. Replies are appended to `feedback-replies.jsonl`; shipped and declined threads also get a row in
   `feedback-handled.jsonl`. The app shows them in **Feedback** on the home screen. A *question* or
   *failed* reply leaves the thread waiting for the user; replying in the app hands it back.

Nothing is pushed to GitHub. The user pushes after seeing it work.

## Files

| Path | Purpose |
|---|---|
| `bin/run` | Orchestrator. `--dry-run` lists the open threads. |
| `bin/setup` | Builds `.data/agent/home`, links and enables the systemd units. Idempotent. |
| `threads.ts` | `open`, `render`, `finish`: the thread logic from `feedback.ts`, for the shell. |
| `prompts/feedback.md` | The session prompt. |
| `hooks/pre-tool.sh` | The sandbox hook. |
| `systemd/` | User service and hourly timer. |

Runtime state lives in `.data/agent/` (gitignored): `home/`, `work/`, `log/run-*.log`,
`claude-output.json`, `test-output.txt`, `deploy-output.txt`.

## Operate

```sh
agent/bin/setup                                  # once, and after git pull
agent/bin/run --dry-run                          # what would be picked up
agent/bin/run                                    # run now
systemctl --user list-timers reading-agent.timer
journalctl --user -u reading-agent.service -n 50
ls -t .data/agent/log | head
```

Needs on the host: Claude Code logged in, `bun` (`~/.bun/bin`), `jq`, `git`, `flock`, docker
access for the user, and `loginctl enable-linger` so the timer fires without a login session.

Tunables (env on the service): `CLAUDE_TIMEOUT` (40m), `CLAUDE_MAX_TURNS` (200).
