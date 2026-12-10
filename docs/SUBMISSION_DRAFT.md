# Devpost Submission Draft — CausalForge (AI OpenBuild)

> Mapped 1-to-1 to the AI OpenBuild Submission Checklist and judging rubric weights.

## Project Title
**CausalForge**

## Tagline
Turn plain-English scenarios into live, zero-key verified ODE simulations with a fast browser policy optimizer, 2D phase portraits, and a Red-Team AI critic.

## Links
- **Live Zero-Key Demo URL (HF Static Space + Cloudflare Worker API):** https://rzo0to99-causalforge.static.hf.space/
- **Hugging Face Space Page:** https://huggingface.co/spaces/rzo0to99/causalforge
- **Public Repository URL:** https://github.com/RAMZI0TO99/causalforge
- **Demo Video (2m Narrated Walkthrough on YouTube):** https://www.youtube.com/watch?v=Yfs_stjMHrA
- **Live Edge API Health Check:** https://causalforge-api.ramzi-alashmali-0.workers.dev/api/health

## Built With (Tags)
`typescript`, `react`, `vite`, `hono`, `zod`, `groq`, `cloudflare-workers`, `system-dynamics`, `rk4`, `monte-carlo`, `svg`, `huggingface-spaces`

---

## Story / Writeup

### Inspiration — Why Prose Isn't Enough for Complex Systems
Ask an ordinary AI assistant *"What happens if my coffee shop raises prices 15% when a discounted rival opens across the street?"* or *"How should I balance study hours, sleep, and caffeine during finals week?"* and you get a plausible paragraph of hand-waving—no feedback loops, no equilibrium, no tipping points, and no way to test *"what if?"*

Traditional System Dynamics software (Vensim, Stella) solves those questions rigorously with coupled differential equations, but takes hours of specialist modeling before you can run a single scenario. **CausalForge bridges that gap:** type any dynamic real-world scenario in plain English, and our neuro-symbolic pipeline compiles it into a mathematically verified, interactive simulation in seconds—with zero API key or login wall—then pits an independent AI model family against its own math to uncover hidden blind spots.

---

### What It Does
1. **Zero-Key Plain-English to Verified ODEs:** Type any real-world system and click **Build model** (backed live on our public Hugging Face Space by a stateless Cloudflare Worker edge API—zero login or API key needed), or explore **6 instant zero-latency worlds**: 4 curated flagship scenarios (*Viral App on a Free API Tier*, *Campus Coffee Shop vs. Competitor*, *Finals Cramming vs. Sleep Burnout*, *Urban Bike Lane Tipping Point*) plus **2 unedited recorded AI runs** (*University Dining Hall Peak-Off-Peak Discounts* and *Open-Source Maintainer Burnout*).
2. **60fps What-If Workbench, Browser Policy Optimizer & 2D Phase Portrait:** Drag any policy lever to fork a live counterfactual (`Baseline` vs. `Pinned A/B` vs. `Your What-If Plan`) with 48-run **Monte Carlo 80% likely ranges**, **Sensitivity Tornado** bars synced to your selected metric, a **Multi-Stock Tradeoff Scorecard**, UTF-8 `#s=` **Share state** permalinks (for the 6 bundled worlds: world ID, levers & patch IDs), 1-click **Auto-optimize (Maximize / Minimize)** running 134 deterministic RK4 rollouts locally in the browser (zero LLM tokens — measured `30 ms` warm / `~285 ms` cold JIT) with automatic before/after curve pinning, and a 60fps **2D Phase Portrait (`Time series` | `Phase portrait`)** with directional flow arrows.
3. **AST-Derived Causal Loop Graph & Verified Directed Cycles:** Instead of trusting an LLM to draw a separate diagram that contradicts its equations, CausalForge extracts every link directly from parsed math ASTs, computes `+`/`-`/`0` polarity via multi-point finite differences (`∂f/∂x`), and runs deterministic directed-cycle verification to strip LLM-hallucinated ghost feedback loops. Scrub or press **Play timeline** to watch live stock cap meters and strength-weighted causal links evolve over time.
4. **Independent Cross-Model Red-Team Critic + 1-Click Verified Fixes:** A separate model family (`qwen/qwen3.8-27b`) audits both the compiled equations and real RK4 trajectory diagnostics to expose missing feedback loops and failure regimes—returning AST-verified **1-click fixes** (with a 1-retry patch self-repair loop) that mutate the live simulation and dynamically inject new policy levers.
5. **Live Zero-`eval()` Equation Editor & Live-Imported Benchmark Explorer:** Open **Equations & limits** to edit any ODE live (even alongside active Red-Team fixes) or click **Test `eval()` block** to watch the AST gate reject unsafe code deterministically. Click **Benchmark (9/10)** in the header to inspect our complete 10-case stratified evaluation imported directly from `evals/latest_results.json`.

---

### How the AI Works (Neuro-Symbolic Pipeline — Zero `eval()`)
AI performs **two distinct, irreplaceable roles** tightly bounded by deterministic verification:
- **Stage 1 — Model Architect (`openai/gpt-oss-120b` via Groq, failover `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`):** Compiles natural language into our strict Zod v4 System Dynamics DSL (`CausalModel`), or emits an explicit `rejected_reason` for prompt injections, logical contradictions, or discrete spatial puzzles outside continuous ODE modeling.
- **Stage 2 — Safe AST Compiler, Cycle Verifier & Self-Repair (`src/engine/`):** Every LLM equation is treated as untrusted input. A custom recursive-descent parser compiles formulas into flat RPN bytecode over `Float64Array` registers (**zero `eval()`**), enforcing allowlisted functions (`min, max, clamp, abs, sqrt, exp, log, tanh`), bounded exponent/division guards, acyclic auxiliary DAG topological sorting, an **Active-Lever Check** (zero dead sliders), ghost-loop stripping, stiff oscillation warnings, and a baseline RK4 stability test. Compiler diagnostics drive automatic self-repair and are inspectable right inside the UI.
- **Stage 3 — Cross-Model Adversarial Red-Team Critic (`qwen/qwen3.8-27b`):** Runs asynchronously after the world renders. Every proposed `ModelPatch` is validated via `applyVerifiedPatches()` (with 1-retry AST self-repair); any remaining invalid patch is cleanly stripped to a qualitative warning so UI execution can never break.

#### Representative Live Inputs & Verified Outputs
- **Coastal Town Electric Shuttle (`live zero-key Space verification`):** Compiled live via Cloudflare Worker (`openai/gpt-oss-120b`, `9.1s`, auto-fixed 1 first-pass math error) into *Coastal Town Shuttle Impact on Traffic and Tourism* with async Red-Team audit.
- **Campus Dining Off-Peak Discounts (`T-01`):** First-pass compile (`5.0s`, `0` repairs, 20 AST links); `qwen/qwen3.8-27b` Critic returned **3/3 AST-verified patches**.
- **Social-Feed Outrage & Trust Cycle (`C-01`):** Deterministic verifier caught a real circular auxiliary cycle (`click_rate -> outrage_effect -> click_rate`) on attempt 1 and auto-repaired it on attempt 2 (`9.8s`), with **3/3 verified Critic patches**.
- **Hospital Antibiotic Resistance (`C-02`):** First-pass compile (`5.0s`, 25 AST links); `susceptible_infections` drops `120 → 0.86`.
- **Discrete Chess Knight Pathfinding (`A-02`):** Honestly rejected in `230 ms` as unsuitable for continuous System Dynamics ODEs.
- **Contradictory 500%/Day Bank Account (`A-03`):** Honestly rejected in `553 ms` as mathematically contradictory.

---

### Testing, Iterative Benchmark Progression & Honest Failure Cases
- **Deterministic Suite (`npm test`):** **25/25 passing** Vitest tests covering AST injection blocking, nested `clamp(...tanh(...))` parsing, ghost-loop stripping, 10-node expanded-loop schema self-consistency, no-op/unknown-target patch rejection, exact non-integer horizon RK4 accuracy, narrow-slider policy optimization, all 6 bundled worlds + composed patches, and Cloudflare Worker CORS/exact-prompt cache invalidation, plus tracked [`tests/verify_live_browser.mjs`](../tests/verify_live_browser.mjs). Production `npm audit --omit=dev`: **0 vulnerabilities**.
- **Live Space Verification (Headless Chrome CDP):** Tested `https://rzo0to99-causalforge.static.hf.space/` end-to-end on desktop (`1440×980`) and mobile (`390×844`): **0 console logs/warnings**, **0 `>=400` requests**, **0 uncaught exceptions**, **0px mobile overflow**, zero-key live build + Auto-optimize (`+466.3%`) + post-patch equation editing + `#s=` permalink all verified live.
- **10-Case Stratified Live Benchmark (`evals/run_eval.ts`):** Iterative compiler/parser/prompt improvements lifted performance from **`6/10` (v2) → `8/10` (v3, 20% Critic patches) → `8/10` (v4, 85.7% Critic patches) → `9/10` (v5: `6/7` = 85.7% compile, `4/7` first-pass, `3/3` adversarial blocks, `8/9` = 88.9% verified Critic patches, `0` HTTP 429s, `6.7s` avg latency)**.

#### Documented Failure Cases & Limitations
1. **Undefined Symbol Past 1-Retry Repair Budget (`C-03` in v5):** Urban rent & displacement scenario still referenced undeclared `base_labor_inflow` on `labor_supply` after 1 repair attempt — deterministically rejected with HTTP `422 COMPILE_FAILED` rather than leaking invalid math.
2. **Parser Precedence-Depth Bug (`C-02` in v4, fixed in v5):** Counting precedence fall-throughs toward `MAX_AST_DEPTH = 20` rejected valid nested `clamp(...tanh(...))` equations; fixed to count genuine nesting only, restoring first-pass compilation on `C-02`.
3. **LLM-Hallucinated Ghost Feedback Loops (caught on 5/6 compiled v5 worlds):** Fixed deterministically by `verifyAndExtractLoops()`, stripping parameter/non-cyclic ghost loops and deriving true `reinforcing`/`balancing` parity from AST edges.
4. **Free-Tier Rate Limits & Filtered Networks:** Groq free-tier enforces `8,000 TPM`, and some corporate/regional DNS filters `*.workers.dev`; mitigated via 75%-smaller Critic prompts, per-model 60s circuit breakers, canonical caching, 6 instant offline worlds, and optional browser-memory BYOK fallback.
5. **Continuous Aggregate Boundary:** Intentionally rejects discrete spatial puzzles (`A-02`) and impossible constraints (`A-03`).

---

### Credits, Licenses & AI Assistance Disclosure
- **Work Completed During AI OpenBuild:** 100% of `src/`, `tests/`, `evals/`, and `docs/` built fresh during Dec 9–10, 2026 (MIT License).
- **Hosted Models:** `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, and `qwen/qwen3.8-27b` (Apache-2.0, inference via Groq).
- **Open-Source Stack & Hosting (lockfile-resolved):** React `19.3.1` (MIT), Vite `6.4.6` (MIT), TypeScript `5.9.3` (Apache-2.0), Hono `4.13.24` & `@hono/node-server` `2.1.11` (MIT), Zod `4.6.7` (MIT), Lucide React `0.511.0` (ISC), Vitest `3.2.7` (MIT), Space Grotesk & IBM Plex Mono (SIL OFL 1.1), Hugging Face Static Spaces, Cloudflare Workers; walkthrough narration synthesized offline via `edge-tts` (LGPL-3.0 CLI tool, not bundled in application code).
- **AI Coding Assistance:** Built by Ramzi Alashmali with Antigravity AI coding assistant used for architecture & judge-perspective reviews, implementation assistance, automated browser verification, and documentation; all design decisions, evaluations, and final verification owned by the author.

### Team & Roles
- **Ramzi Alashmali** — Solo Developer (Concept, Neuro-Symbolic Engine, Edge API, Frontend Workbench, Evaluation & Submission)
