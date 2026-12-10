# Build Log — CausalForge (AI OpenBuild)

> Host guidance: *"Record your prompts or model configuration, data sources, important design choices, and test results. These notes make your submission easier to understand and reproduce."*

## 1. Project Identity

- **Project Name:** CausalForge — Neuro-Symbolic Counterfactual System Simulator
- **One-Line Problem / Goal:** Compile plain-English real-world scenarios into executable, mathematically verified System Dynamics simulations with interactive policy levers, Monte Carlo uncertainty envelopes, AST-derived causal graphs, and an independent cross-model Red-Team Critic.
- **Team & Roles:** Ramzi Alashmali — Solo builder (concept, neuro-symbolic architecture, math engine, frontend, evaluation, deployment).
- **Work Boundary:** 100% of application source code (`src/`), tests (`tests/`), evaluation scripts (`evals/`), and documentation (`docs/`) was written during the AI OpenBuild submission window (Dec 9–10, 2026). Pre-existing open-source libraries and hosted open-weight models are credited below.

---

## 2. Models, Prompts & Configuration

| Component | Provider / Model | Parameters | Purpose | License |
| --- | --- | --- | --- | --- |
| **Model Architect (Primary)** | Groq `openai/gpt-oss-120b` | `response_format: json_object`, `reasoning_effort: low`, `temperature: 0.2`, `max_tokens: 4096` | Compiles user prose into typed System Dynamics DSL (`CausalModel`) or emits structured refusal (`rejected_reason`) for out-of-domain / contradictory inputs | Apache-2.0 |
| **Model Architect (Failover)** | Groq `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` | `response_format: json_object`, `temperature: 0.2`, `max_tokens: 4096` | Automatic failover when primary model encounters 429 rate limits (isolated per-model 60s circuit breaker) | Apache-2.0 |
| **Adversarial Red-Team Critic** | Groq `qwen/qwen3.8-27b` (failover: `gpt-oss-20b` → `gpt-oss-120b`) | `response_format: json_object`, `temperature: 0.25`, `max_tokens: 3500` | Distinct model family audits compiled ODEs + actual RK4 numerical diagnostics and outputs 2–3 critiques with AST-verified 1-click `ModelPatch` mutations | Apache-2.0 |

### Key Prompt & Compiler Design Choices
1. **Zero `eval()` Neuro-Symbolic Boundary (`src/engine/math.ts`):** All LLM-authored equations are treated as untrusted input. A custom recursive-descent parser compiles expressions into flat RPN bytecode over `Float64Array` registers with strict allowlisted functions (`min, max, clamp, abs, sqrt, exp, log, tanh`), bounded exponentiation/division guards, max length `300`, max AST depth `20`, and max nodes `80`.
2. **AST-Derived Graph Faithfulness (`src/engine/verifier.ts`):** Early architecture asked the LLM to output parallel `edges[]` alongside equations—creating drift risk. Instead, causal edges are extracted deterministically from parsed AST identifiers and edge polarity (`+` vs `-`) is computed numerically via central finite differences `∂rhs/∂source`.
3. **Deterministic Active-Lever Check:** Every slider parameter must appear in at least one equation reaching a stock (directly or via acyclic auxiliaries). Dead sliders trigger automatic self-repair.
4. **Prompt Calibration from Empirical Eval Runs:**
   - **Iteration 1 → 2:** Live benchmark run 1 exposed `T-02` failing because the Architect emitted 6 auxiliaries (cap was 5) and verbose prompt tokens contributed to Groq's 8,000 TPM free ceiling. Raised `maxAux` and condensed `ARCHITECT_SYSTEM_PROMPT` by ~30%.
   - **Iteration 2 → 3:** Live benchmark run 2 caught two concrete model habits: (a) `T-02` multiplied continuous rate equations by `dt` (confusing discrete Euler updates with continuous ODE rates `dS/dt`), and (b) `C-01`/`C-03` generated valid 7–8 parameter models exceeding our `maxParams=5` cap. Added explicit *"Write CONTINUOUS rates d(stock)/dt — NEVER reference `dt`"* instruction and raised `maxParams` to `8` (`10` post-patch).

---

## 3. Architectural Decisions & Independent Review Resolutions

Before coding, two independent read-only architecture critics audited `docs/ARCHITECTURE_SPEC.md` and drove four decisive improvements:
1. **Unified Single-Runtime TypeScript Engine:** Consolidated planned Python (FastAPI) + TypeScript engines into one shared `src/engine/` package imported directly by both the Hono Node server and the React frontend—eliminating cross-language RK4/PRNG parity drift and simplifying Docker deployment to a single `node:22-slim` image.
2. **Hugging Face Spaces Iframe Compatibility:** Removed `X-Frame-Options: SAMEORIGIN` (which blocks `huggingface.co` from embedding `*.hf.space`) in favor of `Content-Security-Policy: frame-ancestors 'self' https://huggingface.co https://*.hf.space`.
3. **Async Split Synthesis + Critique Pipeline:** Split `POST /api/synthesize` (~2–5s) from async `POST /api/critique`, so users receive an interactive simulation immediately and a critic rate-limit never blocks or discards a compiled world.
4. **60fps Drag Architecture & Bundled Offline Presets:** Bundled 4 pre-verified showcase worlds (`src/shared/presets.ts`) for instant 0ms first paint even during cold starts or upstream quota exhaustion; slider dragging runs only compiled-RPN deterministic RK4 (`<1ms`), debouncing Monte Carlo (`N=48`) and Sensitivity Tornado (`90ms`).
5. **Preflight Provider Verification:** Verified live endpoints before coding—confirmed Groq's `gpt-oss-120b` (`0.76s`) and `qwen/qwen3.8-27b` (`0.74s`) JSON mode worked cleanly, while Hugging Face Inference Providers returned HTTP `402` (credits required), prompting our multi-model Groq bucket failover + offline preset resilience design.

---

## 4. Open-Source Libraries & Assets

| Library / Asset | Version | License | Role |
| --- | --- | --- | --- |
| React / React DOM | `19.x` | MIT | Interactive UI workbench |
| Vite | `6.x` | MIT | Frontend bundler & dev server |
| TypeScript | `5.8` | Apache-2.0 | End-to-end static typing |
| Hono & `@hono/node-server` | `4.7` / `1.13` | MIT | Lightweight HTTP API & static file server |
| Zod | `3.24` | MIT | Runtime schema validation for LLM outputs & API boundaries |
| Lucide React | `0.511` | ISC | Minimal vector UI icons |
| Vitest | `3.2` | MIT | Automated unit, security, and analytical ODE accuracy tests |
| Space Grotesk & IBM Plex Mono | Google Fonts | SIL OFL 1.1 | Technical UI & tabular monospace equation typography |

---

## 5. AI Assistance Disclosure

- **Development Assistance:** Built with the Antigravity AI coding assistant (used for architecture critique orchestration, TypeScript implementation, unit/eval test scaffolding, headless Chrome verification, and documentation). Every requirement, verification run, visual audit, and submission decision was reviewed and confirmed by Ramzi Alashmali.
- **Runtime AI Components:** Live custom scenario compilation uses Groq-hosted `openai/gpt-oss-120b` (Architect) and `qwen/qwen3.8-27b` (Red-Team Critic) with `openai/gpt-oss-20b` failover. All mathematical integration (RK4, Monte Carlo, Tornado sensitivity) and causal edge/polarity derivation execute deterministically without LLMs.

---

## 6. Chronological Engineering Log

### 2026-12-09
- Pulled official competition rules, deadline (`2026-12-11T04:45:00Z`), judging weights, and submission checklist via Devpost MCP; verified Devpost registration (`ai-openbuild`).
- Drafted `docs/ARCHITECTURE_SPEC.md`, executed dual independent architecture reviews (`egm-zoom-out` + `egm-design`), and ran live Groq/HF preflight checks.
- Implemented unified TypeScript neuro-symbolic core (`src/engine/`), 4 mathematically calibrated presets with verified Red-Team patches (`src/shared/presets.ts`), and 15/15 passing Vitest unit/security/analytical-RK4 tests (`npm audit --omit=dev`: 0 vulnerabilities).
- Built Hono API (`src/server/`) and editorial-scientific React workbench (`src/frontend/`).
- Verified live rendered UI in headless Chrome CDP across desktop (`1440×980`) and mobile (`390×844`): fixed initial mobile overflow (`0px` overflow confirmed), Sensitivity header spacing, and inner auxiliary graph ring radius; captured 5 clean screenshots (`0` console errors, `0` uncaught exceptions).
- Ran stratified 10-case live AI evaluation iterations (`evals/run_eval.ts`), refined compiler caps & continuous-rate prompt rules based on real failure diagnostics, and documented honest failure modes in `docs/EVALUATION.md`.

### 2026-12-10 — Championship Upgrade Pass & Live Deployment
- Published public GitHub repository (`RAMZI0TO99/causalforge`) and free public Hugging Face Static Space (`https://rzo0to99-causalforge.static.hf.space/`); verified live deployment in headless Chrome (`0` console errors, `0` uncaught exceptions).
- Added dual-mode browser AI support (optional in-memory BYOK Groq key directly via CORS on static hosting) plus live zero-`eval()` ODE equation editing and 1-click `Test eval() block` security demonstration.
- Added synced **Play/Pause timeline scrubber** driving live stock level meters and flow-weighted causal graph edges, **3-way Pinned Snapshot comparison**, `#s=` shareable URL hash state, **2 unedited live-compiled `gpt-oss-120b` + `qwen/qwen3.8-27b` benchmark worlds** (`src/shared/liveShowcase.ts`), and an in-app **AI Eval (8/10) & Honest Failure Explorer** modal.
- Expanded Vitest suite to **17/17 passing tests**; synthesized an **89-second neural-narrated `720p` walkthrough video** (`edge-tts` `en-US-AndrewNeural` + H.264) and updated animated walkthrough GIF (`444 KB`).
