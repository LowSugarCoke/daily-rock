# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| --------------------------- | --------------------- | ----------------------------------------- |
| `needs-triage`              | `needs-triage`        | Maintainer needs to evaluate this issue  |
| `needs-info`                | `needs-info`          | Waiting on reporter for more information |
| `ready-for-agent`           | `ready-for-agent`     | Fully specified, ready for an AFK agent  |
| `ready-for-human`           | `ready-for-human`     | Requires human implementation            |
| `wontfix`                   | `wontfix`              | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the right-hand column to match whatever vocabulary you actually use.

## Backend tickets can be `ready-for-agent`

The Rust practice workflow was removed (see `docs/adr/0006-remove-rust-practice.md`), so an AI agent implements backend and frontend code end to end.

- `ready-for-agent`: any fully specified ticket, including ones that change Rust/backend code or mix backend and frontend work.
- `ready-for-human`: only tickets that need something an agent can't do, such as a product decision, a sign-in, or a dashboard setting.
