# CausalForge — Neuro-Symbolic Counterfactual System Simulator

> **AI OpenBuild (Devpost)** — Turn plain-English real-world scenarios into executable, auditable System Dynamics simulations in seconds.
>
> **Live Interactive Demo (zero login wall):** https://rzo0to99-causalforge.static.hf.space/  
> **Hugging Face Space:** https://huggingface.co/spaces/rzo0to99/causalforge  
> **Walkthrough Video (89s Narrated Demo):** https://www.youtube.com/watch?v=iKyJeSoGU2w ([local 720p MP4](assets/demo/causalforge-walkthrough.mp4))

![CausalForge interactive walkthrough](assets/demo/causalforge-walkthrough.gif)

Instead of responding to messy policy or business questions with hand-wavy prose, **CausalForge** compiles natural language into a mathematically verified system of coupled differential equations (ODEs), solves it at 60fps in your browser with Monte Carlo uncertainty ribbons, derives the exact causal loop diagram directly from parsed equation ASTs, and deploys a second independent AI model family as an adversarial **Red-Team Critic** that audits the numerical rollout and offers verified 1-click patches.

---

## Why AI Is Essential Here

| Stage | Component / Model | Role |
| --- | --- | --- |
| **1. Neuro-Symbolic Architect** | Groq `openai/gpt-oss-120b` (failover: `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`) | Translates unconstrained natural language into a typed System Dynamics DSL (`stocks`, `parameters`, acyclic `auxiliaries`, `feedback_loops`), or explicitly refuses prompt injections, logical contradictions, and non-ODE spatial puzzles |
| **2. Deterministic Compiler & Self-Repair** | Pure TypeScript AST Parser + Flat RPN Bytecode Compiler (`src/engine/`) | **Zero `eval()`.** Validates identifier safety, detects auxiliary cycles, enforces an **Active-Lever Check** (zero dead sliders), runs a baseline RK4 stability check, and feeds exact compiler diagnostics back for self-repair if any equation fails |
| **3. Cross-Model Adversarial Red-Team Critic** | Groq `qwen/qwen3.8-27b` (separate model family from Architect) | Audits the compiled model **plus** real RK4 numerical diagnostics (peaks, bound saturations, sensitivity rankings) to expose hidden feedback loops and boundary failures—returning executable `ModelPatch` mutations pre-verified by the compiler before reaching the UI |
| **4. 60fps Browser Counterfactual Workbench** | React 19 + TypeScript + Custom SVG (`src/frontend/`) | Synced **Play/Pause timeline scrubber** updating live stock meter bars & flow-weighted AST causal edges, **3-way Pinned Snapshot comparison** (Baseline vs. Pinned A vs. Live B), shareable `#s=` URL permalinks, 1-click `eval()` AST security tester, 2 unedited live AI-compiled worlds, and an in-app **AI Eval (8/10) & Failure Explorer** modal |

---

## Screenshots

- Desktop Workbench & Patched Counterfactual: [`assets/screenshots/02-counterfactual-and-patch.png`](assets/screenshots/02-counterfactual-and-patch.png)
- AST-Derived Causal Loop Graph & Sensitivity Tornado: [`assets/screenshots/03-causal-graph-and-sensitivity.png`](assets/screenshots/03-causal-graph-and-sensitivity.png)
- Verified Equations & Limitations Inspector: [`assets/screenshots/04-finals-and-equations.png`](assets/screenshots/04-finals-and-equations.png)
- Live Custom Synthesis (`openai/gpt-oss-120b`) + Async Qwen 3.8 Red-Team Audit: [`assets/screenshots/06-live-synthesis-and-critic.png`](assets/screenshots/06-live-synthesis-and-critic.png)
- Mobile Responsive Layout (`390×844`, `0px` overflow): [`assets/screenshots/05-workbench-mobile.png`](assets/screenshots/05-workbench-mobile.png)

---

## Quickstart (Local)

```bash
npm install
# Optional for live custom synthesis (bundled presets work offline without a key):
# Copy .env.example to .env and set GROQ_API_KEY=...

npm test          # 17 unit, security, RK4 analytical truth & live-world verification tests
npm run build     # TypeScript strict check + Vite production bundle (dist/)
npm start         # Serves API + built SPA on http://127.0.0.1:7860
```

Run the reproducible 10-case stratified live AI evaluation benchmark:

```bash
GROQ_API_KEY=... npm run eval
```

---

## Repository Structure

| Path | Description |
| --- | --- |
| `src/engine/` | Unified pure TypeScript neuro-symbolic core (`schema.ts`, `math.ts`, `verifier.ts`, `simulator.ts`, `patch.ts`) |
| `src/shared/presets.ts` | 4 verified flagship scenarios with pre-computed Red-Team Critic patches (instant offline-capable first paint) |
| `src/server/` | Thin Hono Node.js server (`/api/health`, `/api/synthesize`, `/api/critique`), multi-model failover & 429 circuit breaker |
| `src/frontend/` | Editorial-scientific React workbench with responsive SVG charts, causal loop graph, and WCAG 2.2 AA accessibility |
| `tests/` | Vitest suite covering math AST security, RK4 analytical ground truth, cycle/dead-slider detection, and API hardening |
| `evals/` | 10-case stratified live AI evaluation harness + recorded JSON results |
| `docs/` | Competition brief, engineering build log (`BUILD_LOG.md`), evaluation & failure analysis (`EVALUATION.md`), architecture spec |

---

## Credits & Licenses

All application code in `src/`, `tests/`, `evals/`, and `docs/` was written fresh during the AI OpenBuild submission window.

- **AI Models:** `openai/gpt-oss-120b` & `openai/gpt-oss-20b` (Apache-2.0, served via Groq), `qwen/qwen3.8-27b` (Apache-2.0, served via Groq)
- **Open-Source Libraries:** React 19 (MIT), Vite 6 (MIT), TypeScript 5 (Apache-2.0), Hono & `@hono/node-server` (MIT), Zod (MIT), Lucide React (ISC), Vitest (MIT)
- **Typography & Demo Media:** Space Grotesk & IBM Plex Mono (SIL Open Font License 1.1); walkthrough video narration synthesized with Microsoft Edge Neural TTS (`edge-tts`)
- **AI Coding Assistance:** Built by Ramzi Alashmali with Antigravity AI coding assistant used for architecture review, implementation assistance, automated browser verification, and documentation; all design decisions, evaluations, and final verification owned by the author.
