# 0006: Remove the Rust Practice Workflow

## Status
Accepted (2026-12-12). Supersedes [0005](0005-rust-practice-vs-afk-agent-ticket-routing.md).

## Context
The backend used to double as a Rust practice environment: the AI wrote tests and a verified answer in `backend/solutions/`, left a stub in `backend/src/`, and the user wrote the body on a `practice/*` branch, following `docs/rust-learning-plan.md`. All six planned exercises were merged into `feat/redesign`, but the last one was written by the AI, and the user has paused Rust practice. Keeping the workflow meant a second, drifting copy of the backend in `solutions/` and backend tickets that no agent was allowed to pick up.

## Decision
Daily Rock is now just a product. An AI agent implements backend code the same way as frontend code: tests first, then the full implementation in `backend/src/`.

- `backend/solutions/`, `docs/rust-learning-plan.md`, `docs/rust-practice-log.md`, and `docs/practice/` are deleted. They stay in git history.
- Local `practice/*` branches are deleted.
- Backend tickets can be `ready-for-agent` (see `docs/agents/triage-labels.md`).

## Consequences
- Backend tickets (for example #46 and the PWA work in #51) no longer need to wait for the user to write Rust.
- Anyone who wants to practise Rust again should do it in a separate repo, so the product code has one implementation.
