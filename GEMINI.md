# Project Guidelines & Agent Instructions

This file defines the workflows, rules, and standards for AI agents operating in this repository.

## Development Workflows

We follow **Test-Driven Development (TDD)** across the entire stack.

### 1. Rust / Backend (Full Implementation)
*   **Role**: Full Developer (Author of both Tests and Implementation).
*   **Workflow**:
    1.  AI agent writes tests first to define the endpoint, store, or helper behavior (following TDD).
    2.  AI agent then writes the complete, production-ready implementation in `backend/src/` to make those tests pass.
    3.  Before handing off, run `cargo test --locked`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo fmt --all -- --check`, and `cargo check --target wasm32-unknown-unknown`.
*   **No practice scaffolding**: The Rust practice workflow was removed (see `docs/adr/0006-remove-rust-practice.md`). Don't leave stubs, hints, or a separate `solutions/` copy; the code in `backend/src/` is the only implementation.
*   **User context**: The user's daily language is C++. When explaining Rust code, a one-line C++ analogy helps when one exists.

### 2. Frontend (Full Implementation)
*   **Role**: Full Developer (Author of both Tests and Implementation).
*   **Workflow**:
    1.  AI agent writes tests first to define the frontend component or utility behavior (following TDD).
    2.  AI agent then writes the complete, production-ready implementation of the frontend components/logic to make those tests pass.
*   **Goal**: Speed up frontend development using the AI agent, while maintaining high code quality through TDD.

---

## Technical Stack & Standards

### Backend (Rust)
*   Platform: Cloudflare Workers (via `worker-sandbox` or `worker` crate).
*   Web Framework: `axum` routing.
*   Testing: `tokio::test` with `axum-test` (TestServer).
*   **Modular Architecture**: Avoid letting single files (like `store.rs`) grow excessively. When any backend module starts encompassing multiple distinct responsibilities (such as data definitions, in-memory simulations, and database implementations), refactor it into a modular subdirectory (e.g., `store/`).
    *   `models.rs` for shared structs, query structs, and types.
    *   `in_memory.rs` for in-memory store implementations used by tests.
    *   `d1.rs` for production Cloudflare D1 database operations.
    *   `mod.rs` to declare submodules, define primary interface traits, and re-export internal structures so that external imports (like `crate::store::*`) remain completely unchanged and backwards-compatible.

### Frontend (TypeScript / Next.js)
*   **Framework**: Next.js (App Router).
*   **Testing**: Vitest + React Testing Library (configured in `frontend/vitest.config.mts`).
*   **Styling**: Vanilla CSS (or `page.module.css`). Avoid Tailwind unless requested.
