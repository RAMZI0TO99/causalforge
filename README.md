# CausalForge — Neuro-Symbolic Counterfactual System Simulator

[![CI](https://github.com/RAMZI0TO99/causalforge/actions/workflows/ci.yml/badge.svg)](https://github.com/RAMZI0TO99/causalforge/actions/workflows/ci.yml) [![Latest release](https://img.shields.io/github/v/release/RAMZI0TO99/causalforge)](https://github.com/RAMZI0TO99/causalforge/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **AI OpenBuild (Devpost)** — Turn plain-English real-world scenarios into live, mathematically verified what-if simulations in seconds.
>
> **Live Zero-Key Interactive Demo:** https://rzo0to99-causalforge.static.hf.space/  
> **Hugging Face Space:** https://huggingface.co/spaces/rzo0to99/causalforge  
> **Walkthrough Video (2m Narrated Demo):** https://www.youtube.com/watch?v=Yfs_stjMHrA ([local 720p MP4](assets/demo/causalforge-walkthrough.mp4))

![CausalForge interactive walkthrough](assets/demo/causalforge-walkthrough.gif)

Instead of answering messy policy or business questions with hand-wavy prose, **CausalForge** compiles natural language into a mathematically verified system of coupled differential equations (ODEs), solves it at 60fps in your browser with Monte Carlo confidence bands and a fast browser-local policy optimizer (zero LLM tokens), derives the exact causal loop diagram and directed feedback cycles directly from parsed equation ASTs, and deploys a preferred independent AI model family (`qwen/qwen3.8-27b`, with `openai/gpt-oss-20b` failover) as an adversarial **Red-Team Critic** that audits the numerical rollout and offers verified 1-click fixes.

---

## Why AI Is Essential Here

| Stage | Component / Model | Role |
| --- | --- | --- |
| **1. Neuro-Symbolic Architect** | Groq `openai/gpt-oss-120b` (failover: `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`) served via zero-key Cloudflare Worker edge API | Translates unconstrained natural language into a typed System Dynamics DSL (`stocks`, `parameters`, acyclic `auxiliaries`, `feedback_loops`), or explicitly refuses prompt injections, logical contradictions, and discrete spatial puzzles |
| **2. Deterministic Compiler, Cycle Verifier & Self-Repair** | Pure TypeScript AST Parser + Flat RPN Bytecode Compiler (`src/engine/`) | **Zero `eval()`.** Validates identifier safety, detects auxiliary cycles, strips LLM-hallucinated ghost feedback loops via directed AST cycle extraction, enforces an **Active-Lever Check** (zero dead sliders), runs multi-point `∂f/∂x` polarity inference and RK4 stability/oscillation checks, and feeds exact compiler diagnostics back for automatic self-repair |
| **3. Preferred Cross-Model Red-Team Critic** | Groq `qwen/qwen3.8-27b` (preferred; failover: `openai/gpt-oss-20b` → `openai/gpt-oss-120b`) | Audits the compiled model **plus** real RK4 numerical diagnostics (peaks, bound saturations, sensitivity rankings) to expose hidden feedback loops and boundary failures—with a 1-retry AST patch self-repair loop achieving **8/9 (88.9%)** verified executable patches across 3 v5 audits (`5/6` on `qwen/qwen3.8-27b`, `3/3` on `gpt-oss-20b` failover) |
| **4. 60fps Browser Counterfactual Workbench + Optimizer + Phase Portrait** | React 19 + TypeScript + Custom SVG (`src/frontend/`) | Browser-local **Auto-optimize** goal-seek (134 RK4 rollouts, zero LLM tokens — measured `30 ms` warm / `~285 ms` cold JIT), real-time **2D Phase Portrait (X vs. Y attractor trajectories)** with directional flow arrows, **Multi-Stock Tradeoff Scorecard**, 1-click **Live AI & Guardrail test chips** (`Electric shuttles`, `Chess refusal`, `0ms Prompt injection block` preserving user draft), synced **Play/Pause timeline scrubber**, UTF-8 `#s=` permalinks (for the 6 bundled worlds: world ID, levers & patch IDs), and live-imported **Benchmark (9/10)** modal |

---

## Screenshots

- Desktop Hero & 1-Click Live AI / Guardrail Chips: [`assets/screenshots/01-desktop-hero.png`](assets/screenshots/01-desktop-hero.png)
- Instant Browser Policy Optimizer (`+466.3%` across 134 RK4 rollouts, `30 ms` measured warm run): [`assets/screenshots/02-optimized-and-pinned.png`](assets/screenshots/02-optimized-and-pinned.png)
- 60fps 2D Phase Portrait (`Active Users` vs. `Product Reputation` regime shift): [`assets/screenshots/03-phase-portrait.png`](assets/screenshots/03-phase-portrait.png)
- Multi-Stock Tradeoff Scorecard, 1-Click Red-Team Critic Fix (+1 Slider) & AST Causal Loop Graph: [`assets/screenshots/04-critic-and-causal-graph.png`](assets/screenshots/04-critic-and-causal-graph.png)
- Zero-Key Live Synthesis (`openai/gpt-oss-120b`, `5.0s`) on Public HF Space via Cloudflare Worker: [`assets/screenshots/05-live-zero-key-compiled.png`](assets/screenshots/05-live-zero-key-compiled.png)
- 1-Click Honest Domain Guardrail (Discrete Chess Puzzle Refusal): [`assets/screenshots/06-guardrail-refusal.png`](assets/screenshots/06-guardrail-refusal.png)
- Live-Imported 10-Case AI Benchmark Modal: [`assets/screenshots/07-benchmark-modal.png`](assets/screenshots/07-benchmark-modal.png)
- Mobile Responsive Layout (`390×844`, `0px` overflow): [`assets/screenshots/08-mobile-390.png`](assets/screenshots/08-mobile-390.png)

---

## Quickstart (Local & Edge Deploy)

```bash
npm install
# Optional for live local synthesis (or point VITE_API_BASE to the Cloudflare Worker):
# Copy .env.example to .env and set GROQ_API_KEY=...

npm test          # 26 Vitest tests covering security, verification, optimization, CORS & RK4 behavior
npm run build     # TypeScript strict check + Vite production bundle (dist/)
npm start         # Auto-loads local .env (if present) and serves API + built SPA on http://127.0.0.1:7860
node tests/verify_live_browser.mjs  # Reproducible headless Chrome CDP browser smoke check
```

Deploy the stateless edge API to Cloudflare Workers (free tier, `153 KiB` gzipped):

```bash
npx wrangler login
npx wrangler secret put GROQ_API_KEY
npx wrangler deploy
```

Run the reproducible 10-case stratified live AI evaluation benchmark:

```bash
GROQ_API_KEY=... npm run eval
```

For the shortest reviewer-facing summary of the checks, archived live run, and known limits, see [`docs/PORTFOLIO_EVIDENCE.md`](docs/PORTFOLIO_EVIDENCE.md).

---

## Repository Structure

| Path | Description |
| --- | --- |
| `src/engine/` | Unified pure TypeScript neuro-symbolic core (`schema.ts`, `math.ts`, `verifier.ts`, `simulator.ts`, `optimizer.ts`, `patch.ts`) |
| `src/shared/` | `presets.ts` (4 curated flagship worlds) + `liveShowcase.ts` (2 unedited recorded AI runs with verified loops & patches) |
| `src/server/` | Edge-safe core Hono API (`api.ts`, `providers.ts`, `prompts.ts`), Node server (`index.ts`), and Cloudflare Worker entry (`worker.ts`) |
| `src/frontend/` | Editorial-scientific React 19 workbench with SVG forecast/graph visualizations, browser optimizer, and WCAG 2.2 AA accessibility |
| `tests/` | 26 Vitest tests (`engine.test.ts`, `server.test.ts`, `evidence.test.ts`) + reproducible headless Chrome CDP smoke check (`verify_live_browser.mjs`) |
| `evals/` | 10-case stratified live AI evaluation harness + archived progression (`v2_baseline`, `v3`, `v4`, `latest_results.json`) |
| `docs/` | Competition brief, engineering build log (`BUILD_LOG.md`), evaluation & failure analysis (`EVALUATION.md`), architecture spec |

---

## Credits & Licenses

All application code in `src/`, `tests/`, `evals/`, and `docs/` was written fresh during the AI OpenBuild submission window and is licensed under the **MIT License** ([`LICENSE`](LICENSE)).

- **AI Models:** `openai/gpt-oss-120b` & `openai/gpt-oss-20b` (Apache-2.0, served via Groq), `qwen/qwen3.8-27b` (Apache-2.0, served via Groq)
- **Open-Source Libraries (lockfile-resolved):** React `19.3.1` (MIT), Vite `6.4.6` (MIT), TypeScript `5.9.3` (Apache-2.0), Hono `4.13.24` & `@hono/node-server` `2.1.11` (MIT), Zod `4.6.7` (MIT), Lucide React `0.511.0` (ISC), Vitest `3.2.7` (MIT)
- **Infrastructure & Media:** Hugging Face Static Spaces (frontend), Cloudflare Workers (stateless edge API); Space Grotesk & IBM Plex Mono (SIL OFL 1.1); walkthrough video narration synthesized offline using Microsoft Edge Neural TTS via `edge-tts` (LGPL-3.0 CLI tool, not bundled in application code)
- **AI Coding Assistance:** Built by Ramzi Alashmali with Antigravity AI coding assistant used for architecture review, implementation assistance, automated browser verification, and documentation; all design decisions, evaluations, and final verification owned by the author.
