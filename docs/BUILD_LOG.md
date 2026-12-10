# Build Log — CausalForge (AI OpenBuild)

> Host guidance: *"Record your prompts or model configuration, data sources, important design choices, and test results. These notes make your submission easier to understand and reproduce."*

## 1. Project Identity

- **Project Name:** CausalForge — Neuro-Symbolic Counterfactual System Simulator
- **One-Line Problem / Goal:** Compile plain-English real-world scenarios into live, mathematically verified System Dynamics simulations with instant policy optimization, Monte Carlo uncertainty bands, AST-derived causal graphs, and an independent cross-model Red-Team Critic.
- **Team & Roles:** Ramzi Alashmali — Solo builder (concept, neuro-symbolic architecture, math/optimizer engine, edge API, frontend, evaluation, deployment).
- **Work Boundary:** 100% of application source code (`src/`), tests (`tests/`), evaluation scripts (`evals/`), and documentation (`docs/`) was written during the AI OpenBuild submission window (Dec 9–10, 2026). Pre-existing open-source libraries and hosted open-weight models are credited below.

---

## 2. Models, Prompts & Configuration

| Component | Provider / Model | Parameters | Purpose | License |
| --- | --- | --- | --- | --- |
| **Model Architect (Primary)** | Groq `openai/gpt-oss-120b` | `response_format: json_object`, `reasoning_effort: low`, `temperature: 0.2`, `max_tokens: 5120` | Compiles user prose into typed System Dynamics DSL (`CausalModel`) or emits structured refusal (`rejected_reason`) for out-of-domain / contradictory inputs | Apache-2.0 |
| **Model Architect (Failover)** | Groq `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` | `response_format: json_object`, `temperature: 0.2`, `max_tokens: 5120` | Automatic failover when primary model encounters 429 rate limits (isolated per-model 60s circuit breaker) | Apache-2.0 |
| **Adversarial Red-Team Critic** | Groq `qwen/qwen3.8-27b` (failover: `gpt-oss-20b` → `gpt-oss-120b`) | `response_format: json_object`, `temperature: 0.25`, `max_tokens: 3200` | Distinct model family audits compiled ODEs + compact RK4 diagnostics and outputs 2–3 critiques with AST-verified 1-click `ModelPatch` mutations (plus 1-retry AST patch self-repair) | Apache-2.0 |

### Key Prompt & Compiler Design Choices
1. **Zero `eval()` Neuro-Symbolic Boundary (`src/engine/math.ts`):** All LLM-authored equations are treated as untrusted input. A custom recursive-descent parser compiles expressions into flat RPN bytecode over `Float64Array` registers with strict allowlisted functions (`min, max, clamp, abs, sqrt, exp, log, tanh`), bounded exponentiation/division guards, max length `300`, max AST nesting depth `20` (counting genuine structural nesting, not precedence fall-throughs), and max nodes `80`.
2. **AST-Derived Graph Faithfulness & Ghost-Loop Elimination (`src/engine/verifier.ts`):** Causal edges are extracted deterministically from parsed AST identifiers; edge polarity (`+` / `-` / `0`) is computed across 4 simulation timestamps via central finite differences `∂rhs/∂source`. `verifyAndExtractLoops()` verifies every declared feedback loop against real directed AST cycles, computes exact `reinforcing`/`balancing` polarity from `-` edge parity, strips ghost loops, and auto-extracts elementary cycles when needed.
3. **Deterministic Active-Lever Check & Stiff Oscillation Detection:** Every slider parameter must appear in at least one equation reaching a stock (directly or via acyclic auxiliaries), preventing dead sliders. Post-rollout sign-flip oscillation checks flag numerically stiff ODEs.
4. **Deterministic `<25ms` Browser Policy Optimizer (`src/engine/optimizer.ts`):** Combines seeded Mulberry32 Latin-Hypercube global sampling (`110` candidates) with 2 rounds of coordinate-descent polish over compiled RPN RK4 rollouts (`~134` evaluations in `15–51 ms`, zero LLM tokens), automatically pinning the pre-optimization baseline curve for instant A/B comparison.
5. **Empirical Eval-Driven Prompt & Compiler Calibration (`v2 → v5`):**
   - **v2 → v3:** Added explicit continuous-rate rule (*"NEVER reference `dt` inside equations"*) and relaxed Architect `maxParams` (`5 → 8`), lifting pass rate `6/10 → 8/10`.
   - **v3 → v4:** Relaxed `unit` cap (`30 → 48`), aligned Critic post-patch caps with `verifier.ts` (`12` params / `14` aux), added 1-retry Critic AST self-repair, and added `verifyAndExtractLoops()`, lifting verified Critic patches `20% (1/5) → 85.7% (6/7)` with `0` HTTP 429s.
   - **v4 → v5:** Fixed `MAX_AST_DEPTH` precedence-fallthrough bug caught on `C-02`, relaxed `FeedbackLoopSchema.id` cap (`24 → 48`), compacted Critic JSON input by ~75% (`10.2 KB → ~2.6 KB`) for Groq's `8,000 TPM` ceiling, and decoupled critique metadata validation from individual `ModelPatch` verification — lifting overall benchmark pass rate to **`9/10`** and Critic patch validity to **`8/9 (88.9%)`**.

---

## 3. Architectural Decisions & Independent Review Resolutions

1. **Unified Single-Runtime TypeScript Engine:** Consolidated server and browser math into one pure TypeScript `src/engine/` package — eliminating cross-language RK4/PRNG parity drift.
2. **Zero-Key Dual Edge Architecture (HF Static Space + Cloudflare Worker):** Because Hugging Face free accounts restrict Spaces to `sdk: "static"`, we split our Hono API into an edge-safe `src/server/api.ts` deployed to **Cloudflare Workers** (`https://causalforge-api.ramzi-alashmali-0.workers.dev`, `153 KiB` gzipped, `10–27 ms` cold start, encrypted `GROQ_API_KEY` Worker secret, strict CORS allowlist for HF Space, `cf-connecting-ip` rate limiting) while keeping `src/server/index.ts` for local Node/Docker self-hosting and browser BYOK as a silent fallback if rate-limited or offline.
3. **Async Split Synthesis + Critique Pipeline & Race Guards:** Split `POST /api/synthesize` (`~5–9s`) from async `POST /api/critique`, guarded by monotonic sequence tokens and `AbortController` so switching worlds mid-request never overwrites state.
4. **Safe Post-Patch Equation Editing:** Manual equation edits in `InspectorPanel` layer cleanly on top of active Red-Team patches (`baseModel -> applyVerifiedPatches -> manualEquationOverrides -> verifyModel`) with root `<ErrorBoundary>` protection, eliminating any crash risk when editing equations that reference patch-injected symbols.
5. **60fps Drag Architecture & 6 Bundled Worlds:** Bundled 4 curated worlds (`src/shared/presets.ts`) + 2 unedited recorded AI runs (`src/shared/liveShowcase.ts`) for instant 0ms first paint; slider dragging runs synchronous compiled-RPN RK4 (`<1ms`), debouncing Monte Carlo (`N=48`) and Sensitivity Tornado (`90ms`).

---

## 4. Open-Source Libraries & Assets

| Library / Asset | Version | License | Role |
| --- | --- | --- | --- |
| React / React DOM | `^19.0.0` | MIT | Interactive UI workbench |
| Vite | `^6.2.0` | MIT | Frontend bundler & dev server |
| TypeScript | `^5.8.2` | Apache-2.0 | End-to-end static typing |
| Hono / `@hono/node-server` | `^4.7.4` / `^2.1.11` | MIT | Edge-compatible Cloudflare Worker & local Node HTTP API |
| Zod | `^4.6.7` | MIT | Runtime schema validation for LLM outputs & API boundaries |
| Lucide React | `^0.511.0` | ISC | Minimal vector UI icons |
| Vitest | `^3.0.9` | MIT | Automated unit, security, optimizer, Worker CORS & RK4 tests |
| Space Grotesk & IBM Plex Mono | Google Fonts | SIL OFL 1.1 | Technical UI & tabular monospace equation typography |

---

## 5. AI Assistance Disclosure

- **Development Assistance:** Built with the Antigravity AI coding assistant (used for dual independent architecture & judge-perspective audits, TypeScript implementation, unit/eval test scaffolding, headless Chrome CDP verification, and documentation). Every requirement, live deployment, benchmark run, visual audit, and submission decision was reviewed and owned by Ramzi Alashmali.
- **Runtime AI Components:** Live custom scenario compilation uses Groq-hosted `openai/gpt-oss-120b` (Architect) and `qwen/qwen3.8-27b` (Red-Team Critic) with `openai/gpt-oss-20b` failover via our Cloudflare Worker API. All ODE integration (RK4), Monte Carlo envelopes, Tornado sensitivity, policy goal-seek optimization, and causal edge/cycle/polarity derivation execute deterministically without LLMs.

---

## 6. Chronological Engineering Log

### 2026-12-09
- Pulled official competition rules, deadline (`2026-12-11T04:45:00Z`), judging weights, and submission checklist via Devpost MCP; verified Devpost registration (`ai-openbuild`).
- Drafted `docs/ARCHITECTURE_SPEC.md`, executed dual independent architecture reviews (`egm-zoom-out` + `egm-design`), and verified live Groq/HF endpoints before coding.
- Implemented unified TypeScript neuro-symbolic core (`src/engine/`), 4 mathematically calibrated presets (`src/shared/presets.ts`), Hono API (`src/server/`), editorial-scientific React workbench (`src/frontend/`), and initial 15/15 Vitest suite (`npm audit --omit=dev`: 0 vulnerabilities).
- Ran headless Chrome CDP verification and v2→v3 stratified live benchmarks (`6/10 → 8/10`).

### 2026-12-10 — Championship Hardening, Browser Optimizer & Zero-Key Edge Deployment
- Published public GitHub repository (`RAMZI0TO99/causalforge`) and Hugging Face Static Space (`https://rzo0to99-causalforge.static.hf.space/`); produced an 89-second neural-narrated `720p` walkthrough video (`https://www.youtube.com/watch?v=iKyJeSoGU2w`) and animated GIF (`444 KB`).
- Executed a deep 4-part self-audit (2 fresh independent judge-persona reviews + live Chrome CDP inspection + Devpost payload audit) and resolved every P0/P1/P2 finding:
  - Deployed stateless **Cloudflare Worker edge API** (`https://causalforge-api.ramzi-alashmali-0.workers.dev`, `153 KiB` gzipped, encrypted `GROQ_API_KEY` secret) and wired it into the HF Static Space — giving judges **zero-key live AI synthesis and async Red-Team Critique** on the public demo.
  - Added **deterministic AST cycle verification** (`verifyAndExtractLoops()`), fixed the `MAX_AST_DEPTH` precedence-fallthrough bug, added Critic AST self-repair + decoupled patch schema validation, and compacted Critic prompts by ~75%.
  - Built `<50ms` **browser Policy Optimizer** (`src/engine/optimizer.ts`) with automatic A/B baseline pinning, a real-time **2D Phase Portrait (`Time series` | `Phase portrait`)** with directional flow arrows, a **Multi-Stock Tradeoff Scorecard**, and **3 one-click Live AI & Guardrail demo chips** (`Electric shuttles` live build in `5.0s`, `Chess puzzle` refusal, `0ms` prompt-injection block).
  - Fixed post-patch equation-edit WSOD crash, added `AbortController` race guards, fixed causal graph dimming trap & auxiliary truncation, separated chart hover vs. locked scrubber, synced selected stock across Tornado/Summary, wired `EvalModal` directly to `evals/latest_results.json` with WCAG focus trap, and simplified primary UI copy.
- Expanded Vitest suite to **22/22 passing tests** (`0` prod vulnerabilities); ran v4 & v5 live benchmarks reaching **`9/10`** overall pass rate and **`8/9` (88.9%)** verified Critic patches; re-captured clean recorded AI showcase worlds (`src/shared/liveShowcase.ts`); verified the live HF Space + Cloudflare Worker end-to-end in headless Chrome (`0` console logs, `0` `>=400` requests, `0` exceptions, `0px` mobile overflow, live zero-key synthesis verified in `9.1s`).
