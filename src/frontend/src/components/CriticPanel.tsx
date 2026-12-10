import { Check, Loader2, RefreshCw, ShieldAlert, Wrench } from "lucide-react";
import type { Critique } from "../../../engine/schema.ts";

interface Props {
  critiques: Critique[];
  appliedPatchIds: Set<string>;
  conflictingPatchIds: Set<string>;
  isLoading: boolean;
  error: string | null;
  criticModel?: string;
  onTogglePatch: (critiqueId: string) => void;
  onRetryCritique: () => void;
}

const CATEGORY_LABEL: Record<Critique["category"], string> = {
  missing_feedback_loop: "Missing feedback loop",
  unrealistic_assumption: "Unrealistic assumption",
  boundary_failure: "Boundary failure",
  delay_or_unit_gap: "Delay or unit gap",
};

const SEV_LABEL: Record<Critique["severity"], string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function CriticPanel({
  critiques,
  appliedPatchIds,
  conflictingPatchIds,
  isLoading,
  error,
  criticModel,
  onTogglePatch,
  onRetryCritique,
}: Props) {
  if (isLoading) {
    return (
      <div role="status" aria-live="polite" className="critic-card">
        <p
          className="critic-body"
          style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}
        >
          <Loader2 size={16} className="spin" aria-hidden="true" />
          Auditing simulation equations and trajectory with independent Critic (Qwen 3.8 27B)…
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="critic-card" role="alert">
        <p className="critic-body">{error}</p>
        <button type="button" className="btn-secondary" onClick={onRetryCritique}>
          <RefreshCw size={13} aria-hidden="true" />
          Retry Red-Team audit
        </button>
      </div>
    );
  }

  if (critiques.length === 0) {
    return (
      <div className="critic-card">
        <p className="critic-body">No Red-Team critiques loaded for this model yet.</p>
        <button type="button" className="btn-secondary" onClick={onRetryCritique}>
          <ShieldAlert size={13} aria-hidden="true" />
          Run Red-Team audit
        </button>
      </div>
    );
  }

  return (
    <div className="critic-list">
      {criticModel && (
        <div className="lever-meta">
          <span>Auditor: {criticModel}</span>
          <span>
            {appliedPatchIds.size} {appliedPatchIds.size === 1 ? "fix" : "fixes"} applied
          </span>
        </div>
      )}

      {critiques.map((c) => {
        const isApplied = appliedPatchIds.has(c.id);
        const isConflict = conflictingPatchIds.has(c.id);
        const newSliderCount = c.patch?.add_parameters?.length ?? 0;

        return (
          <article
            key={c.id}
            className={`critic-card ${isApplied ? "critic-card--applied" : ""}`}
          >
            <div className="critic-card-head">
              <h3 className="critic-title">{c.title}</h3>
              <span className={`sev-badge sev-badge--${c.severity}`}>
                {SEV_LABEL[c.severity]} · {CATEGORY_LABEL[c.category]}
              </span>
            </div>

            <p className="critic-body">{c.explanation}</p>

            <div className="critic-failure">
              <strong>Where this model breaks:</strong> {c.failure_scenario}
            </div>

            {c.patch ? (
              <div className="critic-patch-row">
                <span className="critic-patch-desc">
                  {c.patch_summary || "Verified fix updates the model equations live."}
                </span>
                <button
                  type="button"
                  className={`btn-patch ${isApplied ? "btn-patch--applied" : ""}`}
                  disabled={isConflict && !isApplied}
                  aria-pressed={isApplied}
                  onClick={() => onTogglePatch(c.id)}
                >
                  {isApplied ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      Revert fix
                    </>
                  ) : isConflict ? (
                    "Conflicts with active fix"
                  ) : (
                    <>
                      <Wrench size={13} aria-hidden="true" />
                      Apply fix{newSliderCount > 0 ? ` (+${newSliderCount} slider${newSliderCount > 1 ? "s" : ""})` : ""}
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="lever-meta">
                <span>Qualitative boundary warning (no automatic equation patch).</span>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
