# CausalForge portfolio evidence

This page gives a reviewer a reproducible path from the repository to the live demo.

## Local verification

Run these commands from a clean checkout.

```bash
npm ci
npm test
npm run build
npm audit --omit=dev
```

The verified local result on 20 December 2026 was 26 passing Vitest tests and a successful production build. The suite also checks that the archived benchmark summary agrees with its individual case rows. The production dependency audit reported zero vulnerabilities. The full development dependency audit reported three advisories through the pinned Vitest 3.2.7 toolchain. Updating Vitest requires a major-version compatibility check and is tracked separately from the application behavior.

## Archived live evaluation

The in-app benchmark imports [`evals/latest_results.json`](../evals/latest_results.json), an archived run from 10 December 2026.

| Measure | Recorded result |
| --- | --- |
| Scenarios | 10 |
| Expected outcomes passed | 9 |
| Compile targets | 6 of 7 |
| First-pass compiles | 4 of 7 |
| Verified Critic patches | 8 of 9 |
| Architect model | `openai/gpt-oss-120b` |
| Preferred Critic model | `qwen/qwen3.8-27b` |

The one failed compile is `C-03`, an urban rent and worker-displacement scenario that still references an unresolved symbol after one repair attempt. This artifact is a bounded demonstration run, not a claim of production accuracy.

## Demo path

1. Open the [live CausalForge demo](https://rzo0to99-causalforge.static.hf.space/).
2. Start with a bundled world so the browser-local simulator works without an API key.
3. Open the benchmark modal to inspect the archived cases and outcome labels.
4. Try the guardrail chips to see prompt injection and out-of-domain refusal behavior.
5. Inspect the equation, causal graph, sensitivity, and Red-Team Critic panels as separate evidence surfaces.

The Worker was redeployed on 20 December 2026 as version `419f80d2-7d76-4d72-bad6-f1e5158be0ed`. The configured workers.dev hostname currently fails DNS resolution from this environment, so live health and CORS remain unverified. The manual CI probe now requires a reachable API base URL instead of silently testing a stale endpoint. Live synthesis also depends on the hosted provider and can be unavailable when the free-tier provider is rate limited.

## Release boundary

The project is presented as an experimental simulation workbench. The deterministic parser, verifier, simulator, browser optimizer, and recorded benchmark are the supported review surface. The hosted language-model path remains an external dependency, and model outputs are accepted only after schema and numerical verification.
