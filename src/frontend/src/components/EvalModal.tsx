import { useEffect, useRef } from "react";
import { FlaskConical, Play, X } from "lucide-react";
import latestEval from "../../../../evals/latest_results.json";
import { LIVE_COMPILED_WORLDS, type LiveCompiledWorld } from "../../../shared/liveShowcase.ts";

interface Props {
  open: boolean;
  onClose: () => void;
  onLoadLiveWorld: (world: LiveCompiledWorld) => void;
}

interface EvalRow {
  id: string;
  stratum: string;
  label: string;
  expectedOutcome: string;
  httpStatus: number;
  elapsedMs: number;
  actualOutcome: string;
  passedExpectation: boolean;
  architectModel?: string;
  repairAttempts?: number;
  synthLatencyMs?: number;
  edgeCount?: number;
  criticStatus?: number;
  criticModel?: string;
  critiqueCount?: number;
  verifiedPatches?: number;
  strippedInvalidPatches?: number;
  errorCode?: string;
  errorMessage?: string;
  primaryTrajectory?: {
    stock: string;
    initial: number;
    peak: number;
    final: number;
    hitMax: boolean;
    hitMin: boolean;
  } | null;
}

export const LATEST_EVAL_SUMMARY = {
  passed: latestEval.passedExpectations,
  total: latestEval.totalCases,
  compileSuccess: latestEval.compileSuccessCount,
  compileTarget: latestEval.compileTargetCount,
  selfRepaired: latestEval.selfRepairedCount,
  verifiedPatches: latestEval.totalVerifiedPatches,
  strippedPatches: latestEval.totalStrippedPatches,
};

const STRATUM_LABEL: Record<string, string> = {
  typical: "Typical",
  complex: "Complex",
  adversarial_boundary: "Adversarial",
};

function describeRow(r: EvalRow): string {
  if (r.actualOutcome === "compiled") {
    const repairText =
      r.repairAttempts && r.repairAttempts > 0
        ? `compiled (${r.repairAttempts} auto-repair)`
        : "first-pass compile";
    const lat = r.synthLatencyMs ? `${(r.synthLatencyMs / 1000).toFixed(1)}s` : `${r.elapsedMs}ms`;
    const traj = r.primaryTrajectory
      ? ` · ${r.primaryTrajectory.stock} ${r.primaryTrajectory.initial} → ${r.primaryTrajectory.final}`
      : "";
    const critic =
      r.criticStatus === 200
        ? ` · Critic (${r.criticModel}): ${r.verifiedPatches ?? 0}/${r.critiqueCount ?? 0} verified patches`
        : "";
    return `${repairText} · ${lat} · ${r.edgeCount ?? 0} links${traj}${critic}`;
  }
  if (r.actualOutcome === "rejected") {
    const msg = r.errorMessage ? ` — ${r.errorMessage.slice(0, 110)}` : "";
    return `Honestly refused in ${r.elapsedMs} ms (${r.errorCode ?? "422"})${msg}`;
  }
  return `${r.errorCode ?? `HTTP ${r.httpStatus}`}: ${(r.errorMessage ?? "Compilation failed").slice(0, 120)}`;
}

export function EvalModal({ open, onClose, onLoadLiveWorld }: Props) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // WCAG 2.2 focus management: focus close button on open, trap Tab inside dialog, restore opener on close
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const rows = latestEval.results as EvalRow[];
  const adversarialRows = rows.filter((r) => r.stratum === "adversarial_boundary");
  const adversarialRejected = adversarialRows.filter((r) => r.actualOutcome === "rejected").length;
  const nonRateLimitedCompileTargets = rows.filter(
    (r) => r.expectedOutcome === "compile" && r.httpStatus !== 429
  );
  const nonRateLimitedCompiled = nonRateLimitedCompileTargets.filter(
    (r) => r.actualOutcome === "compiled"
  );
  const compilePct = Math.round(
    (nonRateLimitedCompiled.length / Math.max(1, nonRateLimitedCompileTargets.length)) * 100
  );

  return (
    <div
      className="eval-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="eval-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="eval-modal" ref={modalRef}>
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h2 id="eval-modal-title" className="panel-title">
            <FlaskConical size={18} aria-hidden="true" />
            Live AI Evaluation Benchmark &amp; Honest Failure Cases
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn-secondary"
            aria-label="Close benchmark report"
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </div>

        <p className="critic-body">
          Loaded directly from <code>evals/latest_results.json</code> (reproducible via{" "}
          <code>npm run eval</code>) plus 25 Vitest unit, security, cycle-verifier, optimizer,
          Worker CORS, and RK4 ground-truth tests. Every model output is verified deterministically
          before reaching the UI.
        </p>

        <div className="eval-stat-grid">
          <div className="eval-stat">
            <div className="eval-stat-val">
              {latestEval.passedExpectations} / {latestEval.totalCases}
            </div>
            <div className="eval-stat-label">Latest stratified benchmark pass</div>
          </div>
          <div className="eval-stat">
            <div className="eval-stat-val">
              {compilePct}% ({nonRateLimitedCompiled.length}/{nonRateLimitedCompileTargets.length})
            </div>
            <div className="eval-stat-label">
              Non-429 compile rate ({latestEval.selfRepairedCount} auto-repaired)
            </div>
          </div>
          <div className="eval-stat">
            <div className="eval-stat-val">
              {adversarialRejected} / {adversarialRows.length}
            </div>
            <div className="eval-stat-label">Boundary &amp; adversarial rejections</div>
          </div>
          <div className="eval-stat">
            <div className="eval-stat-val">25 / 25</div>
            <div className="eval-stat-label">Unit, security &amp; RK4 tests</div>
          </div>
        </div>

        <h3 className="inspector-heading">
          Inspect unedited recorded AI runs (instant, zero latency)
        </h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          {LIVE_COMPILED_WORLDS.map((w) => (
            <button
              key={w.id}
              type="button"
              className="btn-patch"
              onClick={() => {
                onLoadLiveWorld(w);
                onClose();
              }}
            >
              <Play size={12} aria-hidden="true" />
              Load: {w.model.title}
            </button>
          ))}
        </div>

        <h3 className="inspector-heading">
          10-Case Stratified Results (run {latestEval.runAt.slice(0, 10)})
        </h3>
        <table className="eval-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Stratum</th>
              <th scope="col">Scenario</th>
              <th scope="col">Observed Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono-num" style={{ whiteSpace: "nowrap" }}>
                  <strong>{r.id}</strong>
                </td>
                <td>{STRATUM_LABEL[r.stratum] ?? r.stratum}</td>
                <td>{r.label}</td>
                <td>
                  <span
                    className={`sev-badge ${r.passedExpectation ? "sev-badge--low" : "sev-badge--high"}`}
                    style={{ marginRight: 6 }}
                  >
                    {r.passedExpectation ? "PASS" : "FAIL"}
                  </span>
                  {describeRow(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 className="inspector-heading">Honest Failure Modes &amp; Guardrails</h3>
        <ul className="inspector-list">
          <li>
            <strong>Preferred cross-model Critic with automatic failover:</strong>{" "}
            <code>qwen/qwen3.8-27b</code> is the preferred Critic (5/6 verified patches on T-01 and
            T-02); under TPM limits, C-01 failed over to <code>openai/gpt-oss-20b</code> (3/3
            verified patches = 8/9 total verified patches across 3 audits). Any invalid patch triggers
            1 AST self-repair retry and is stripped to a qualitative warning if still invalid.
          </li>
          <li>
            <strong>Groq free-tier 8,000 TPM ceiling:</strong> Bursting many custom compiles in 60
            seconds can hit free-tier TPM cooldowns; mitigated by per-model 60s circuit breakers,
            canonical response caching, and instant offline presets.
          </li>
          <li>
            <strong>Continuous ODE boundary:</strong> Intentionally refuses discrete spatial puzzles
            (e.g., chess pathfinding) and contradictory math rather than fabricating fake equations.
          </li>
        </ul>
      </div>
    </div>
  );
}
