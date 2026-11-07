#!/usr/bin/env bash
# PreToolUse hook for the sandboxed feedback-agent session. The session may edit and
# commit in its worktree and run bun; everything that reaches outside is the
# orchestrator's job (push, docker, systemd) or off limits (the state folder, the
# vault, the deploy config, the agent's own code).
set -euo pipefail
input="$(cat)"
tool="$(printf '%s' "$input" | jq -r '.tool_name // empty')"
deny() { echo "[agent] $1" >&2; exit 2; }

case "$tool" in
  Bash)
    cmd="$(printf '%s' "$input" | jq -r '.tool_input.command // empty')"
    if grep -qE '(^|[[:space:]&;|])git[[:space:]]+push\b' <<<"$cmd"; then
      deny "git push is the orchestrator's job; just commit on this branch."
    fi
    if grep -qE '(^|[[:space:]&;|])(docker|gh|systemctl|ssh|scp|rsync|sudo|curl|wget)[[:space:]]' <<<"$cmd"; then
      deny "$cmd: not available in the agent sandbox. Work from the repo files only."
    fi
    if grep -qE '(\.data/|deploy/\.env|/vault|\.reading-queue|agent/)' <<<"$cmd"; then
      deny "that path is outside what the agent may touch."
    fi
    ;;
  Edit|Write|MultiEdit|NotebookEdit)
    path="$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')"
    if grep -qE '(^|/)(agent|deploy|\.data|tools)(/|$)|(^|/)CLAUDE\.md$' <<<"$path"; then
      deny "$path: the agent may not edit this. Only the app, its tests, README and the guide."
    fi
    ;;
esac
exit 0
