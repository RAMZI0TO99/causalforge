# AI OpenBuild — Workspace Agent Rules

## Competition Context & Deadline
- **Hackathon:** AI OpenBuild (`https://ai-openbuild.devpost.com/`, slug: `ai-openbuild`)
- **Hard Submission Deadline:** `2026-12-11T04:45:00Z` (Dec 10, 11:45 PM EST / Dec 11, 07:45 AM UTC+3)
- **Full Brief:** Read `docs/COMPETITION_BRIEF.md` before making scope or submission decisions.

## Judging Optimization (1–5 scale)
Optimize every architecture, UI, and documentation decision for the official weights:
1. **AI Integration & Technical Execution (30%, Tie-Breaker #1):** AI must perform a meaningful, irreplaceable task — never a thin prompt wrapper. Favor working end-to-end execution over unbuilt promises.
2. **Originality & Problem Framing (25%, Tie-Breaker #2):** Frame one specific, memorable job cleanly.
3. **Usefulness & User Experience (25%):** Fast first impression, clear controls, accessible UI, zero login wall on the live demo, and built-in sample scenarios/fallback UX if external APIs hit rate limits.
4. **Testing & Communication (20%):** Keep `docs/BUILD_LOG.md` and `docs/EVALUATION.md` updated as you build. Always document representative inputs/outputs **and at least one honest failure case or limitation**.

## Mandatory Repository & Safety Guardrails
- **Zero Secrets in Git:** Never commit `.env`, API keys, OAuth files, tokens, or private user data. Keep local credentials outside the repo and read them via environment variables or gitignored `.local/` helpers.
- **Honest Attribution & AI Disclosure:** Credit all models, datasets, APIs, and OSS libraries with licenses in `docs/BUILD_LOG.md` and `docs/SUBMISSION_DRAFT.md`. Distinguish hackathon work from pre-existing code.
- **No Unapproved External Mutations:** Do not register for the hackathon, publish public repositories/demos, or submit on Devpost without explicit user confirmation.
- **Verify Before Claiming Done:** Run actual commands/tests and inspect live rendered behavior before reporting features or fixes complete.
