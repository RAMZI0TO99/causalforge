# Devpost Submission Draft — CausalForge (AI OpenBuild)

> Mapped 1-to-1 to the AI OpenBuild Submission Checklist and judging rubric weights.

## Project Title
**CausalForge**

## Tagline
Turn messy real-world scenarios into executable system-dynamics simulations with live sliders, Monte Carlo ribbons, and a Red-Team AI critic.

## Links
- **Live Demo URL (public, zero login wall):** https://rzo0to99-causalforge.static.hf.space/
- **Hugging Face Space Page:** https://huggingface.co/spaces/rzo0to99/causalforge
- **Public Repository URL:** https://github.com/RAMZI0TO99/causalforge
- **Demo Video (89s Narrated Walkthrough on YouTube):** https://www.youtube.com/watch?v=iKyJeSoGU2w
- **Visual Walkthrough (GIF & 720p MP4 in repo):** https://github.com/RAMZI0TO99/causalforge/blob/main/assets/demo/causalforge-walkthrough.mp4

## Built With (Tags)
`typescript`, `react`, `vite`, `hono`, `zod`, `groq`, `system-dynamics`, `rk4`, `monte-carlo`, `svg`, `docker`, `huggingface-spaces`

---

## Story / Writeup

### Inspiration — Why Prose Isn't Enough for Complex Systems
Ask an ordinary AI assistant *"What happens if my coffee shop raises prices 15% when a discounted rival opens across the street?"* or *"How should I balance study hours, sleep, and caffeine during finals week?"* and you get a plausible paragraph of hand-waving—no feedback loops, no equilibrium, no tipping points, and no way to test *"what if?"*

Traditional System Dynamics tools (Vensim, Stella) solve those questions rigorously with coupled differential equations, but take hours of specialist modeling before you can run a single scenario. **CausalForge bridges that gap:** describe any dynamic real-world system in plain English, and our neuro-symbolic pipeline compiles it into a mathematically verified, interactive simulation in seconds—then pits a second independent AI model against its own math to expose hidden blind spots.

---

### What It Does
1. **Plain-English to Executable ODEs:** Type any real-world scenario (or explore 4 instant offline-ready showcase worlds: *Viral App on a Free API Tier*, *Campus Coffee Shop vs. Competitor*, *Finals Cramming vs. Sleep Burnout*, and *Urban Bike Lane Tipping Point*). CausalForge compiles your prompt into coupled stocks, interactive policy levers, acyclic auxiliary equations, and named feedback loops.
2. **60fps Counterfactual Workbench:** Drag any policy slider to fork a live counterfactual (`Baseline` dashed vs. `Your Intervention` solid cobalt) with seeded **Monte Carlo uncertainty envelopes (`P10–P90`, 48 runs)** and ranked **Sensitivity Tornado** bars showing which lever actually moves the needle.
3. **AST-Derived Causal Loop Graph:** Instead of trusting an LLM to draw a separate diagram that might contradict its equations, CausalForge extracts every dependency directly from the parsed math ASTs and computes edge polarity (`+` reinforcing / `-` balancing) numerically via local finite differences (`∂f/∂x`). Click any feedback loop (`R1`, `B1`) to highlight its exact cycle.
4. **Independent Cross-Model Red-Team Critic + 1-Click Patches:** A separate model family (`qwen/qwen3.8-27b`) audits both the compiled equations and the real RK4 trajectory diagnostics (peaks, bound saturations, sensitivity) to uncover missing feedback loops and failure regimes—returning AST-verified **1-click patches** that mutate the live simulation and even inject new policy sliders on the fly.

---

### How the AI Works (Neuro-Symbolic Pipeline — Zero `eval()`)
AI performs **two distinct, irreplaceable roles** tightly bounded by deterministic verification:
- **Stage 1 — Model Architect (`openai/gpt-oss-120b` via Groq, failover `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`):** Compiles natural language into our strict Zod-validated System Dynamics DSL (`CausalModel`), or returns an explicit `rejected_reason` for prompt injections, logical contradictions, or discrete spatial puzzles outside continuous ODE modeling.
- **Stage 2 — Deterministic Safe Compiler & Self-Repair (`src/engine/`):** Every LLM equation is treated as untrusted input. A custom recursive-descent parser compiles formulas into flat RPN bytecode over `Float64Array` registers (**zero `eval()`**), enforcing allowlisted functions (`min, max, clamp, abs, sqrt, exp, log, tanh`), bounded exponent/division guards, acyclic auxiliary DAG ordering, an **Active-Lever Check** (zero dead sliders), and a baseline RK4 stability smoke test. If any rule fails, exact compiler diagnostics feed back into an automatic self-repair retry.
- **Stage 3 — Cross-Model Red-Team Critic (`qwen/qwen3.8-27b`):** Runs asynchronously after the world renders so users never wait on a second hop. Every proposed `ModelPatch` is pre-verified by `applyVerifiedPatches()` on the server (and re-verified client-side during multi-patch composition) before reaching the UI.

#### Representative Live Inputs & Outputs
- **Campus Dining Off-Peak Discounts (`T-01`):** Compiled 3 stocks, 8 policy levers, and 16 AST edges (`8.3s`, rescued via 1 self-repair). `waiting_students` dropped `200 → 0`; `qwen/qwen3.8-27b` Critic produced **3/3 AST-verified patches** catching an unimplemented budget constraint, static service capacity, and missing satisfaction feedback.
- **Open-Source Maintainer Burnout (`T-02`):** Compiled 4 stocks, 8 levers, 5 auxiliaries, and 21 AST edges on the first pass (`9.3s`, `0` repairs), showing issue `backlog` climbing `20 → 1,908` without co-maintainer onboarding.
- **Hospital Antibiotic Overuse (`C-02`):** Compiled 4 stocks, 6 levers, and 18 AST edges on the first pass (`10.7s`), capturing `susceptible_infections` dropping `200 → 3.66` as resistant strains emerge.
- **Discrete Chess Knight Pathfinding (`A-02`):** Honestly rejected in `658 ms` (*"discrete chess pathfinding puzzle, unsuitable for a continuous system dynamics model"*).
- **Contradictory Bank Account (`A-03` — 500%/day growth forever yet `<$10`):** Honestly rejected in `809 ms` as mathematically contradictory.

---

### How We Tested & Honest Limitations / Failure Cases
- **Deterministic Tests (`npm test`):** **15/15 passing** Vitest tests covering math AST security/injection resistance, exact RK4 match against analytical `S₀·e^(rt)` within `10⁻⁴`, cycle/dead-slider rejection, Monte Carlo determinism, all 4 presets + composed patches, and HF-Spaces iframe-safe headers.
- **Live Browser & Accessibility Verification:** Verified rendered desktop (`1440×980`) and mobile (`390×844`) views via headless Chrome CDP (`0` console errors, `0` uncaught exceptions, `0px` mobile overflow, live slider + Critic patch DOM mutation verified).
- **Stratified Live AI Benchmark (`evals/run_eval.ts`):** Evaluated 10 stratified scenarios across Typical, Complex, and Adversarial/Boundary strata. Fixing two empirical v2 bugs (discrete `dt` rate confusion + overly strict `maxParams=5` cap) lifted overall pass rate from **`6/10` → `8/10`** (**`5/6` = 83.3%** of non-rate-limited compile targets; **`3/3` = 100%** adversarial/boundary rejections).
- **Documented Failure Cases & Constraints:**
  1. *Verbose Schema Failure (`T-04`):* Failed after 1 repair attempt when an LLM emitted a >30-char unit string (`parameters.5.unit`); relaxed unit cap to 48 chars afterward.
  2. *Failover Critic Patch Drop:* While `qwen/qwen3.8-27b` achieved `7/7` valid AST patches across smoke/v1/v2 runs, failing over to smaller `openai/gpt-oss-20b` during TPM pressure produced `4/5` invalid ODE patches—which our verifier cleanly stripped to qualitative warnings without breaking the UI.
  3. *Groq Free-Tier 8,000 TPM Burst Ceiling (`C-01`):* Back-to-back custom compilations within 60s can saturate free-tier TPM; mitigated with per-model 60s circuit breakers, prompt caching, and 4 bundled offline-capable presets.
  4. *Domain Boundary:* Models continuous aggregate stocks and flows only (intentionally rejects discrete spatial/grid puzzles rather than inventing fake ODEs).

---

### Credits, Licenses & AI Assistance Disclosure
- **Work Completed During AI OpenBuild:** 100% of `src/`, `tests/`, `evals/`, and `docs/` built fresh during the event.
- **Hosted Models:** `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, and `qwen/qwen3.8-27b` (Apache-2.0, inference via Groq free tier).
- **Open-Source Stack:** React 19 (MIT), Vite 6 (MIT), TypeScript 5 (Apache-2.0), Hono & `@hono/node-server` (MIT), Zod 4 (MIT), Lucide React (ISC), Vitest (MIT), Space Grotesk & IBM Plex Mono (SIL OFL 1.1).
- **AI Coding Assistance:** Built with Antigravity AI coding assistant for architecture critique, implementation assistance, automated browser verification, and documentation drafting; all decisions, live tests, and final verification owned by Ramzi Alashmali.

---

### Team & Roles
- **Ramzi Alashmali** — Solo Developer (Concept, Neuro-Symbolic Engine, Frontend Workbench, Evaluation & Submission)

---

## Pre-Submission Gate
- [x] Registered for `ai-openbuild` on Devpost (verified `2026-12-09`)
- [x] 15/15 deterministic unit/security/RK4 tests passing & `0` production npm vulnerabilities
- [x] 6 real prototype screenshots captured & visually verified (`0` console errors, `0px` mobile overflow)
- [x] Stratified live AI benchmark executed with documented failure cases (`docs/EVALUATION.md`)
- [x] Public GitHub repo published (`https://github.com/RAMZI0TO99/causalforge`)
- [x] Public Hugging Face Static Space deployed & verified live in Chrome (`https://rzo0to99-causalforge.static.hf.space/`)
- [x] Interactive walkthrough GIF + 720p MP4 recorded & verified (`assets/demo/causalforge-walkthrough.mp4`)
- [x] Final Devpost project created, gallery + YouTube walkthrough uploaded & submitted via Devpost MCP (`https://devpost.com/software/causalforge-9mvw0u`)
