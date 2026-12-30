# Vibe Learning Codex development

This branch adapts Tasihi89/vibe-learning and chimestone/vibe-learning. Preserve upstream history, MIT copyright and license, and all bundled vendor notices.

The browser uses existing SVG/NDJSON answer protocol in answer-spec.md. The default CLI backend uses codex-agent.mjs; explicit experimental App Server uses app-server-agent.mjs and app-server-home.mjs, a dedicated login profile, and verified effective configuration. platform.mjs resolves the official CLI. Do not mix user work files into the checkout, commit credentials or learning data, enable shell tools or bypass sandbox, or automatically publish changes.

Use Windows local scripts and the same data directory / port to start/stop. For tests run npm test and, where a browser is available, node check.mjs with a synthetic project. Real-model testing costs quota; use a small synthetic prompt and tell the user exactly what was verified.

Default service is 127.0.0.1 only; use the read-only, ephemeral Codex CLI adapter. Keep compatibility limits clear: CLI item.completed events are not token streaming; App Server delta events were verified with a dedicated ChatGPT login and real live E2E; new versions still require re-verification. Never run App Server on the normal user CODEX_HOME. Do not claim permission controls equivalent to Claude’s tool allowlist.
