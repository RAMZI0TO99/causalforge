# CausalForge — Architecture & Technical Specification (v2 — Post-Goldfish Review)

> **Competition:** AI OpenBuild (`ai-openbuild.devpost.com`) · **Hard Deadline:** `2026-12-11T04:45:00Z`  
> **Target User & Problem Framing:** Students, builders, analysts, and curious decision-makers who face messy multi-variable systems (pricing, burnout, viral scaling, campus or civic policies) and currently have to choose between hand-wavy LLM prose ("raising prices might lose customers") or PhD-level system dynamics software (Vensim/Stella). **CausalForge** compiles plain English into an executable, auditable counterfactual simulation in seconds—complete with live policy sliders, Monte Carlo uncertainty ribbons, an AST-verified causal-loop graph, and an independent cross-model Red-Team Critic that audits the math and proposes verified 1-click patches.
> **MVP Cut-Line:** Core unified TypeScript engine (`zod` + safe compiled RPN math + RK4 + Monte Carlo + Tornado + patch verifier) → Thin Node/Hono server (3 endpoints + Groq/HF Router failover + circuit breaker) → Editorial-scientific React workbench with 4 flagship bundled presets → 12-case live eval benchmark → Verified public HF Docker Space + screenshots + walkthrough video + Devpost submission.

---

## 1. Unified Single-Runtime TypeScript Architecture

One pure TypeScript engine (`src/engine/`) shared directly between the Node API server (`src/server/`), the Vite+React frontend (`src/frontend/`), unit tests (`vitest`), and live AI evals (`evals/`). Zero cross-language drift; single `node:22-slim` Docker deployment on port `7860`.

```text
User Scenario (Prose or Bundled Preset)
        │
        ▼
[POST /api/synthesize — fast ~2-5s path]
  1. Trust boundary: Zod input cap (1,200 chars) + deterministic injection screen
  2. Model Architect: Groq `openai/gpt-oss-120b` (fallback: Groq `qwen/qwen3.8-27b` → HF Router `Qwen/Qwen3.8-27B`)
     • Strict JSON output with explicit `rejected_reason` refusal field
     • Per-provider circuit breaker (60s cooldown on 429), 18s timeout
  3. Deterministic Verifier (`verifyModel`):
     • Global unique IDs (no collisions with reserved `t` or math functions)
     • Safe AST → flat RPN bytecode compiler (ZERO eval/exec)
     • Acyclic auxiliary DAG topological sort
     • Active-Lever Check (every parameter referenced by >=1 equation reaching a stock)
     • Baseline RK4 stability smoke test (zero NaN/Inf + saturation/flatline diagnostics)
     • Deterministic AST edge extraction + finite-difference `∂rhs/∂var` polarity
  4. Max 1 self-repair retry feeding exact compiler errors back to Architect
        │
        ▼  (UI renders interactive simulation + causal graph IMMEDIATELY)
[POST /api/critique — async non-blocking rail]
  • Distinct model family: Groq `qwen/qwen3.8-27b` (fallback: Groq `openai/gpt-oss-120b` → HF Router `deepseek-ai/DeepSeek-V4.1-Flash`)
  • Audits compiled `CausalModel` + exact RK4 diagnostics (initial/peak/final/saturation/sensitivity)
  • Returns 2–3 structured critiques + optional `ModelPatch` pre-verified by `verifyModel()`
        │
        ▼
[60fps Browser Counterfactual Workbench (React + TypeScript)]
  • Bundled verified presets (`src/shared/presets.ts`) for 0ms offline-capable first paint
  • Dragging sliders runs ONLY compiled-RPN deterministic intervention (`<1ms`, true 60fps)
  • Monte Carlo (N=48 seeded Mulberry32, R-7 P10/P50/P90) + Tornado debounced 90ms
  • Multi-patch composition re-verified live in client by `verifyModel()`
  • Deterministic real-time Divergence Insights (zero thin-wrapper `/api/explain` LLM calls)
```

---

## 2. Safe System-Dynamics DSL & Math Specification

### 2.1 `CausalModel` Schema (`zod`)
- `id`, `title`, `summary`, `domain`, `time_unit` (e.g., `"days"`, `"weeks"`, `"months"`)
- `horizon: number` (`5..365`, unambiguous total duration in `time_unit`), `dt: number` (`0.1..1.0`, enforced `steps = round(horizon / dt) <= 400`)
- `primary_stock_id: string`
- `stocks` (Architect cap `3–5`, post-patch cap `6`): `id`, `label`, `unit`, `initial`, `min`, `max` (`min < max`, finite within `[-1e12, 1e12]`, `min <= initial <= max`), `equation`, `description`
- `parameters` (Architect cap `3–5`, post-patch cap `8`): `id`, `label`, `unit`, `value`, `min`, `max`, `step`, `uncertainty_pct` (`0.02..0.35`), `description`
- `auxiliaries` (Architect cap `0–5`, post-patch cap `8`): `id`, `label`, `unit`, `equation`, `description`
- `feedback_loops` (Architect cap `1–3`, post-patch cap `6`): `id`, `name`, `type` (`"reinforcing" | "balancing"`), `nodes: string[]`, `explanation`
- `assumptions: string[]`, `known_limitations: string[]`
- **Graph Edges (`derivedEdges`):** Computed deterministically from parsed AST dependencies of every stock & auxiliary equation; polarity (`"+" | "-"`) computed via local central finite difference `∂rhs/∂source` at baseline (optionally annotated with LLM rationale if provided). Zero graph-to-ODE drift.

### 2.2 Safe Math Grammar & Bytecode Evaluator (Zero `eval()`)
- IEEE-754 `float64` literals only; pre-normalize `**` → `^`.
- Precedence (lowest to highest): `+ -` → `* /` → unary `+ -` → right-associative `^` (so `-x^2` parses as `-(x^2)`).
- Allowed identifiers: `stocks ∪ parameters ∪ auxiliaries ∪ { t }` (`t` is read-only simulation time, reserved against user IDs).
- Allowed functions (strict allowlist): `min(a,b)`, `max(a,b)`, `clamp(x,lo,hi)`, `abs(x)`, `sqrt(x)`, `exp(x)`, `log(x)`, `tanh(x)`.
- Guards & limits: max length `300` chars, max AST depth `20`, max nodes `80`.
  - `div(a, b)`: if `|b| < 1e-9`, divides by `(b < 0 ? -1e-9 : 1e-9)` and increments `divisionGuardCount`.
  - `pow(a, b)`: clamps `b` to `[-20, 20]`; guards `a < 0` with non-integer `b` or `a == 0 && b <= 0` safely to `0` with `domainGuardCount`; clamps outputs to `[-1e12, 1e12]`.
  - `exp(x)`: clamps `x` to `[-30, 30]`. `log(x)`: `Math.log(Math.max(x, 1e-9))`. `sqrt(x)`: `Math.sqrt(Math.max(x, 0))`.
- Compilation: validated AST compiles once into flat RPN instruction list executed over indexed `Float64Array` registers (`<0.5ms` per RK4 rollout).

### 2.3 `ModelPatch` (Red-Team Critic)
Scoped for high compile reliability:
- `add_parameters?: Parameter[]`
- `add_auxiliaries?: Auxiliary[]`
- `update_equations?: Record<string, string>`
- `update_bounds?: Record<string, { min?: number; max?: number }>` (auto-clamps `initial` into new bounds)
- `add_feedback_loops?: FeedbackLoop[]`
Both Baseline and Intervention are computed on the `activeModel` (with an optional "Compare vs Unpatched" delta readout). Multi-patch combinations are re-verified live in the browser; incompatible toggles display a clear conflict indicator.

---

## 3. Simulation Engine Details
1. **RK4 Integrator:** Intermediate substeps (`k2, k3, k4`) clamp stock states to `[min, max]` before evaluating auxiliaries and rates; records `hitMin`, `hitMax`, `peak`, `peakTime`, `trough`, `initial`, `final`, and `isFlatline`.
2. **Monte Carlo (`N = 48`):** Fixed 32-bit masked Mulberry32 PRNG (`seed = 42`), symmetric triangular draw `(u1 + u2 - 1)` scaled by `uncertainty_pct * (max - min)` around active lever value, clamped to `[min, max]`, R-7 linear-interpolated `p10`, `p50`, `p90`.
3. **Sensitivity Tornado:** Perturbs each parameter `±15%` of `[min, max]` around active value. Computes primary stock `final` delta, with automatic fallback/toggle to `peak` delta if `max(|final_delta|) < 1e-6` (handles transient outbreak/burnout peaks cleanly).

---

## 4. API & Security Hardening (`src/server/`)
- **Endpoints:** `GET /api/health`, `POST /api/synthesize`, `POST /api/critique`.
- **Headers (HF Spaces iframe-safe!):**
  - `Content-Security-Policy: frame-ancestors 'self' https://huggingface.co https://*.hf.space;`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - *(No `X-Frame-Options: SAMEORIGIN`, so Hugging Face Spaces embedding works cleanly.)*
- **Quotas & Resilience:** Conservative budget limiter (`6 synth/min` global, `3/min` per forwarded IP), normalized prompt cache (`Map` capped at 64 entries; degraded responses cached only 60s), sanitized error JSON `{ error: { code, message, recoverable } }` — zero stack traces or secrets exposed.

---

## 5. Evaluation & Submission Plan
- **`vitest` unit suite:** Safe math parser/security abuse tests (`__proto__`, `eval`, unknown symbols, recursion depth, `0^-1`, `-2^0.5`, `9^9^9`), DAG cycle detection, active-lever check, RK4 accuracy (analytic exponential/logistic ground truth!), Monte Carlo determinism, patch verification, and validation of all 4 bundled presets.
- **`evals/run_eval.ts` (12 stratified live scenarios):** 4 typical + 4 complex/ambiguous + 4 edge/adversarial (including prompt injection & intentional non-ODE spatial/discrete-agent boundary test for honest failure-case documentation in `docs/EVALUATION.md`).
- **Deployment & Deliverables:** Single `node:22-slim` Dockerfile for Hugging Face Spaces (`port 7860`), public GitHub repo, real browser-verified screenshots, walkthrough video, and complete Devpost submission via MCP.
