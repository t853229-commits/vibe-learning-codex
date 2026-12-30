# Codex port / Windows preview

## Design and boundaries

This independent branch keeps upstream's SVG/NDJSON answer grammar and browser UI. It replaces the command-line backend with the official Codex CLI. The previous design document remains the history of the Claude edition. The Windows entry point is now a generated Node launcher and shortcut, rather than a PowerShell script; this does not require changing the machine's script policy.

The app uses a separate Windows data directory `data-codex/`, a separate service identifier, and port 4188 by default so the original edition is not interrupted. Only loopback (127.0.0.1) is served. Existing Host/Origin checks remain.

Codex runs with a newly created temporary cwd, ignored user configuration, ephemeral sessions, read-only sandbox, no approval escalation, and disabled shell/unified execution/apps/plugins. The adapter forwards runtime settings selectively; it does not read or copy authentication credentials. Default web search disabled; optional cached web search. This is intentionally more restrictive than the upstream Claude file tool allowlist. No claim of token-level streaming: the stable CLI emits completed agent-message events, which are forwarded to the existing NDJSON browser protocol. The app server on the tested CLI version did not accept the same user-config isolation flag, so it is not the default backend.

The learning page continues to show diagrams, selected-text follow-up, review/recollection and knowledge-map interactions. It cannot automatically inspect or save arbitrary local files. Give it permitted text in the question instead. Mac and Linux startup integrations are unverified in this preview.

## Verification

- Windows 11, Node.js v26.3.1, Codex CLI 0.177.4 with a normal authenticated ChatGPT login.
- `npm test`: two test cases, passing. Safe CLI args and environment, Windows shortcut/launcher with Chinese and space paths, HTTP start, repeated reuse, source-change restart, JSON text+draw response, rate limit mapping, saved answer re-open, process cancellation, and service stop. No real model use by this suite.
- Synthetic live question: asked the configured Codex CLI to return a single JSON object; successfully received it.
- One real browser E2E: the generic question "用一张简单图解释 Java 队列的先进先出（FIFO）；只讲两个元素依次进出。" Created topic via the existing /api/new endpoint and generated answer via /api/ask. Browser reported completed answer, QA=1 and FIG=1 (39 seconds from the post-navigation timer). The answer displayed a four-step FIFO diagram. This test used a separate temporary data directory and port, and consumed normal Codex allowance.
- `node check.mjs <synthetic-topic>`: passed at 1500×900, 1143×1000, 2048×1100, 390×844. Checks include rendering, step navigation, notes, marks, maps, return navigation, recollection page, and deletion interactions. These UI interaction tests do not prove every possible model answer remains valid.

No live codebase or personal credentials were included in tests or committed. Verify your own CLI model availability, output quality, and usage on your account.

## 0.2.0 preview: dedicated App Server

The optional App Server mode uses standard JSON-RPC stdio and a separate user-owned profile outside the checkout, not the interactive Codex profile. Login is delegated to the official CLI and normal OAuth flow; credential material is never copied or logged. The startup handshake verifies isolated home, effective features, empty external tools/instructions and appropriate authentication, and then confirms the ephemeral thread permissions before submitting the question. If any of these checks fail, no prompt is submitted. No automatic backend fallback.

Tests: seven automated cases pass (including original Windows CLI regression, multiple incremental RPC events/answer phases, configuration rejection, forbidden tool requests, no auth, interrupted/failed turns, child cancellation, and non-overwriting home verification). Real unauthenticated App Server probe on Codex 0.177.4 confirms effective configuration and safely returns session_expired before submitting prompts. A live minimal JSON question also passed after strengthening the CLI fallback. The four-width browser interaction regression passed on the isolated synthetic FIFO fixture (1500×900, 1143×1000, 2048×1100, 390×844). Authenticated browser E2E passed after a normal separate ChatGPT login. The synthetic Java LIFO lesson completed with QA=1 and FIG=1, about 33 seconds from the post-navigation timer. The browser observed 1,361 actual answer deltas and the first delta preceded completion by 27.552 seconds. The saved lesson passed all four browser interaction sizes. A separate live cancellation test received nine deltas, issued turn/interrupt, received the server ACK and interrupted status, and verified process closure with cancelled result (9.461 seconds elapsed). The 0.177.4 CLI reports successful login status on stderr, so the status checker classifies both streams only when exit code is zero; regression-tested without printing raw status.
