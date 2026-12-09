import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BarChart3, Code2, Cpu, KeyRound, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { applyVerifiedPatches } from "../../engine/patch.ts";
import type { CausalModel, Critique, PipelineTelemetry } from "../../engine/schema.ts";
import {
  runDeterministic,
  runMonteCarlo,
  runSensitivity,
  summarizeDivergence,
} from "../../engine/simulator.ts";
import { verifyModel } from "../../engine/verifier.ts";
import { PRESET_SCENARIOS, type PresetScenario } from "../../shared/presets.ts";
import { critiqueInBrowser, synthesizeInBrowser } from "./browserAi.ts";
import { CausalGraph } from "./components/CausalGraph.tsx";
import { CriticPanel } from "./components/CriticPanel.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { InspectorPanel } from "./components/InspectorPanel.tsx";
import { PolicyLevers } from "./components/PolicyLevers.tsx";
import { SensitivityTornado } from "./components/SensitivityTornado.tsx";
import { TrajectoryChart } from "./components/TrajectoryChart.tsx";

type RightTab = "critic" | "sensitivity" | "inspector";

function initTelemetry(): PipelineTelemetry {
  return {
    architectModel: "Verified preset (live GPT-OSS-120B ready)",
    criticModel: "Pre-verified audit (live Qwen 3.8 27B ready)",
    repairAttempts: 0,
    latencyMs: 0,
    cached: true,
    source: "preset",
    warnings: [],
  };
}

export default function App() {
  const initialPreset = PRESET_SCENARIOS[0];

  const [activePresetId, setActivePresetId] = useState<string | null>(initialPreset.id);
  const [promptInput, setPromptInput] = useState<string>(initialPreset.prompt);
  const [baseModel, setBaseModel] = useState<CausalModel>(initialPreset.model);
  const [critiques, setCritiques] = useState<Critique[]>(initialPreset.critiques);
  const [appliedPatchIds, setAppliedPatchIds] = useState<string[]>([]);
  const [telemetry, setTelemetry] = useState<PipelineTelemetry>(() =>
    initTelemetry()
  );

  const [selectedStockId, setSelectedStockId] = useState<string>(
    initialPreset.model.primary_stock_id
  );
  const [leverOverrides, setLeverOverrides] = useState<Record<string, number>>({});
  const [debouncedOverrides, setDebouncedOverrides] = useState<Record<string, number>>({});
  const [rightTab, setRightTab] = useState<RightTab>("critic");
  const [sensitivityMode, setSensitivityMode] = useState<"auto" | "final" | "peak">("auto");

  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isCritiquing, setIsCritiquing] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [criticError, setCriticError] = useState<string | null>(null);
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(null);
  const [byokGroqKey, setByokGroqKey] = useState<string>("");
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);

  const debounceRef = useRef<number | null>(null);

  // Detect whether the Node API backend is present (vs. static Space / GitHub Pages)
  useEffect(() => {
    let active = true;
    fetch("/api/health", { signal: AbortSignal.timeout(2500) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active) setBackendAvailable(Boolean(d && d.status === "ok"));
      })
      .catch(() => {
        if (active) setBackendAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Debounce heavy Monte Carlo + Tornado (90ms) while deterministic drag runs synchronously (<1ms)
  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setDebouncedOverrides(leverOverrides);
    }, 90);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [leverOverrides]);

  // Verify base model & composed active model with Red-Team patches
  const baseVerified = useMemo(() => {
    const res = verifyModel(baseModel, { postPatch: true });
    if (!res.ok) throw new Error(res.errors.join("; "));
    return res;
  }, [baseModel]);

  const activePatches = useMemo(
    () =>
      appliedPatchIds
        .map((id) => critiques.find((c) => c.id === id)?.patch)
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
    [appliedPatchIds, critiques]
  );

  const activeVerified = useMemo(() => {
    if (activePatches.length === 0) return baseVerified;
    const patched = applyVerifiedPatches(baseModel, activePatches);
    return patched.ok ? patched : baseVerified;
  }, [baseModel, baseVerified, activePatches]);

  // Detect any unapplied critique patch that would conflict with currently applied patches
  const conflictingPatchIds = useMemo(() => {
    const conflicts = new Set<string>();
    if (activePatches.length === 0) return conflicts;
    for (const c of critiques) {
      if (!c.patch || appliedPatchIds.includes(c.id)) continue;
      const test = applyVerifiedPatches(baseModel, [...activePatches, c.patch]);
      if (!test.ok) conflicts.add(c.id);
    }
    return conflicts;
  }, [baseModel, critiques, appliedPatchIds, activePatches]);

  const activeModel = activeVerified.model;
  const activeBaseline = activeVerified.baseline;

  // Synchronous <1ms deterministic intervention for smooth 60fps lever dragging
  const intervention = useMemo(
    () => runDeterministic(activeVerified.compiled, leverOverrides),
    [activeVerified.compiled, leverOverrides]
  );

  // Debounced Monte Carlo P10-P90 uncertainty bands + Sensitivity Tornado
  const monteCarlo = useMemo(
    () => runMonteCarlo(activeVerified.compiled, debouncedOverrides, 48, 42),
    [activeVerified.compiled, debouncedOverrides]
  );

  const sensitivity = useMemo(
    () =>
      runSensitivity(
        activeVerified.compiled,
        debouncedOverrides,
        activeModel.primary_stock_id,
        sensitivityMode
      ),
    [activeVerified.compiled, debouncedOverrides, activeModel.primary_stock_id, sensitivityMode]
  );

  const divergence = useMemo(
    () => summarizeDivergence(activeModel, activeBaseline, intervention, leverOverrides),
    [activeModel, activeBaseline, intervention, leverOverrides]
  );

  const baseParamIds = useMemo(
    () => new Set(baseModel.parameters.map((p) => p.id)),
    [baseModel.parameters]
  );

  const hasLeversChanged = divergence.changedLevers.length > 0;

  const loadPreset = (preset: PresetScenario) => {
    setActivePresetId(preset.id);
    setPromptInput(preset.prompt);
    setBaseModel(preset.model);
    setCritiques(preset.critiques);
    setAppliedPatchIds([]);
    setLeverOverrides({});
    setDebouncedOverrides({});
    setSelectedStockId(preset.model.primary_stock_id);
    setTelemetry(initTelemetry());
    setBannerError(null);
    setCriticError(null);
    setIsCritiquing(false);
  };

  const fetchCritique = async (modelToAudit: CausalModel) => {
    setIsCritiquing(true);
    setCriticError(null);
    try {
      if (backendAvailable === false) {
        if (!byokGroqKey.trim()) {
          setCriticError("Connect a free Groq API key (in-memory only) to run live Qwen 3.8 Red-Team audits on static hosting.");
          return;
        }
        const direct = await critiqueInBrowser(modelToAudit, byokGroqKey.trim());
        setCritiques(direct.critiques);
        setTelemetry((prev) => ({
          ...prev,
          criticModel: direct.criticModel,
          criticLatencyMs: direct.latencyMs,
        }));
        return;
      }

      const res = await fetch("/api/critique", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelToAudit }),
      });
      const data = (await res.json()) as {
        critiques?: Critique[];
        telemetry?: { criticModel: string; latencyMs: number };
        error?: { message: string };
      };
      if (!res.ok) {
        setCriticError(data.error?.message ?? "Red-Team audit unavailable right now.");
        return;
      }
      setCritiques(data.critiques ?? []);
      if (data.telemetry) {
        setTelemetry((prev) => ({
          ...prev,
          criticModel: data.telemetry!.criticModel,
          criticLatencyMs: data.telemetry!.latencyMs,
        }));
      }
    } catch (err) {
      setCriticError(
        err instanceof Error
          ? err.message
          : "Network error contacting Red-Team Critic. Your simulation still works locally."
      );
    } finally {
      setIsCritiquing(false);
    }
  };

  const handleSynthesize = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (trimmed.length < 10) {
      setBannerError("Describe a dynamic scenario in at least 10 characters.");
      return;
    }

    if (backendAvailable === false && !byokGroqKey.trim()) {
      setShowKeyInput(true);
      setBannerError(
        "Static Space mode: enter a free Groq API key (kept in memory only) to compile custom prose live, or explore the 4 verified worlds & live ODE editor below."
      );
      return;
    }

    setIsSynthesizing(true);
    setBannerError(null);
    setCriticError(null);

    try {
      if (backendAvailable === false) {
        const direct = await synthesizeInBrowser(trimmed, byokGroqKey.trim());
        setActivePresetId(null);
        setBaseModel(direct.model);
        setCritiques([]);
        setAppliedPatchIds([]);
        setLeverOverrides({});
        setDebouncedOverrides({});
        setSelectedStockId(direct.model.primary_stock_id);
        setTelemetry(direct.telemetry);
        setRightTab("critic");
        void fetchCritique(direct.model);
        return;
      }

      const res = await fetch("/api/synthesize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: trimmed }),
      });
      const data = (await res.json()) as {
        model?: CausalModel;
        telemetry?: PipelineTelemetry;
        error?: { code: string; message: string };
      };

      if (!res.ok || !data.model) {
        setBannerError(
          data.error?.message ??
            "Could not synthesize a valid simulation model. Try refining the scenario or pick a preset."
        );
        return;
      }

      // Immediately render verified world (~2-5s), then stream Red-Team audit asynchronously
      setActivePresetId(null);
      setBaseModel(data.model);
      setCritiques([]);
      setAppliedPatchIds([]);
      setLeverOverrides({});
      setDebouncedOverrides({});
      setSelectedStockId(data.model.primary_stock_id);
      if (data.telemetry) setTelemetry(data.telemetry);
      setRightTab("critic");

      void fetchCritique(data.model);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : "Unable to reach the synthesis API. All built-in presets remain 100% interactive offline."
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleTogglePatch = (critiqueId: string) => {
    setAppliedPatchIds((prev) =>
      prev.includes(critiqueId)
        ? prev.filter((id) => id !== critiqueId)
        : [...prev, critiqueId]
    );
  };

  const appliedPatchSet = useMemo(() => new Set(appliedPatchIds), [appliedPatchIds]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-workbench">
        Skip to simulation workbench
      </a>

      <header className="top-header">
        <div className="brand-row">
          <div className="brand-title-group">
            <h1 className="brand-title">CausalForge</h1>
            <p className="brand-subtitle">
              Compile plain-English scenarios into verifiable system-dynamics simulations
            </p>
          </div>

          <div className="telemetry-strip" aria-label="Active AI pipeline status">
            <span
              className={`telemetry-pill ${telemetry.source === "live" ? "telemetry-pill--live" : ""}`}
            >
              <Cpu size={13} aria-hidden="true" />
              {telemetry.source === "live"
                ? `Live (${telemetry.architectModel}, ${telemetry.latencyMs}ms)`
                : telemetry.source === "cache"
                  ? "Cached live model"
                  : "Verified preset"}
            </span>
            {telemetry.repairAttempts > 0 && (
              <span className="telemetry-pill">
                AST self-repair: {telemetry.repairAttempts}
              </span>
            )}
            {appliedPatchIds.length > 0 && (
              <span className="telemetry-pill telemetry-pill--patch">
                {appliedPatchIds.length} Red-Team patch active
              </span>
            )}
            {backendAvailable === false && (
              <button
                type="button"
                className="btn-secondary"
                style={{ minHeight: 26, padding: "2px 9px", fontSize: "0.76rem" }}
                onClick={() => setShowKeyInput((v) => !v)}
              >
                <KeyRound size={12} aria-hidden="true" />
                {byokGroqKey.trim() ? "Groq key connected" : "Connect Groq key"}
              </button>
            )}
          </div>
        </div>

        {backendAvailable === false && showKeyInput && (
          <div className="status-banner status-banner--info" style={{ marginBottom: 4 }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              <label htmlFor="byok-groq-key" style={{ fontWeight: 600, fontSize: "0.84rem" }}>
                Optional free Groq API key (browser memory only, never stored)
              </label>
              <input
                id="byok-groq-key"
                type="password"
                className="composer-input mono-num"
                style={{ minHeight: 34, padding: "5px 10px", fontSize: "0.82rem" }}
                placeholder="gsk_... (free at console.groq.com)"
                value={byokGroqKey}
                onChange={(e) => setByokGroqKey(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowKeyInput(false)}
            >
              Done
            </button>
          </div>
        )}

        <form className="composer-form" onSubmit={handleSynthesize}>
          <div className="composer-input-wrap">
            <label htmlFor="scenario-prompt" className="sr-only">
              Describe a real-world system or policy scenario
            </label>
            <textarea
              id="scenario-prompt"
              rows={2}
              className="composer-input"
              maxLength={1200}
              placeholder="Describe any dynamic system (e.g., What happens when a campus dining hall adds off-peak discounts?)"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSynthesize(e);
                }
              }}
            />
          </div>
          <button type="submit" className="btn-primary" disabled={isSynthesizing}>
            {isSynthesizing ? (
              <>
                <Loader2 size={16} className="spin" aria-hidden="true" />
                Compiling ODEs…
              </>
            ) : (
              <>
                <Sparkles size={16} aria-hidden="true" />
                Build model
              </>
            )}
          </button>
        </form>

        <div className="preset-row" role="group" aria-label="Sample scenarios">
          <span className="preset-label">Sample worlds:</span>
          {PRESET_SCENARIOS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-chip ${activePresetId === preset.id ? "preset-chip--active" : ""}`}
              aria-pressed={activePresetId === preset.id}
              onClick={() => loadPreset(preset)}
            >
              {preset.chipLabel}
            </button>
          ))}
        </div>
      </header>

      {bannerError && (
        <div className="status-banner status-banner--error" role="alert">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <AlertCircle size={16} aria-hidden="true" />
            {bannerError}
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setBannerError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <main id="main-workbench">
        <div className="world-banner">
          <div>
            <h2 className="world-title">{activeModel.title}</h2>
            <p className="world-summary">{activeModel.summary}</p>
          </div>
          <span className="world-domain-tag">
            {activeModel.domain} / {activeModel.horizon} {activeModel.time_unit}
          </span>
        </div>

        <div className="workbench-grid">
          <div className="left-column">
            <ErrorBoundary label="Trajectory chart">
              <TrajectoryChart
                model={activeModel}
                selectedStockId={selectedStockId}
                onSelectStock={setSelectedStockId}
                baseline={activeBaseline}
                intervention={intervention}
                unpatchedBaseline={appliedPatchIds.length > 0 ? baseVerified.baseline : null}
                monteCarlo={monteCarlo}
                divergence={divergence}
                hasLeversChanged={hasLeversChanged}
                activePatchCount={appliedPatchIds.length}
              />
            </ErrorBoundary>

            <ErrorBoundary label="Causal loop graph">
              <CausalGraph
                model={activeModel}
                derivedEdges={activeVerified.derivedEdges}
                intervention={intervention}
                selectedStockId={selectedStockId}
                onSelectStock={setSelectedStockId}
              />
            </ErrorBoundary>
          </div>

          <div className="right-column">
            <PolicyLevers
              parameters={activeModel.parameters}
              baseParamIds={baseParamIds}
              overrides={leverOverrides}
              onChangeLever={(id, value) =>
                setLeverOverrides((prev) => ({ ...prev, [id]: value }))
              }
              onResetLevers={() => {
                setLeverOverrides({});
                setDebouncedOverrides({});
              }}
            />

            <section className="panel" aria-label="Model analysis and audit tools">
              <div className="tab-bar" role="tablist" aria-label="Analysis tabs">
                <button
                  type="button"
                  role="tab"
                  id="tab-critic"
                  aria-selected={rightTab === "critic"}
                  aria-controls="panel-critic"
                  className={`tab-btn ${rightTab === "critic" ? "tab-btn--active" : ""}`}
                  onClick={() => setRightTab("critic")}
                >
                  <ShieldAlert size={15} aria-hidden="true" />
                  Red-Team Critic
                  <span className="tab-count">{critiques.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-sensitivity"
                  aria-selected={rightTab === "sensitivity"}
                  aria-controls="panel-sensitivity"
                  className={`tab-btn ${rightTab === "sensitivity" ? "tab-btn--active" : ""}`}
                  onClick={() => setRightTab("sensitivity")}
                >
                  <BarChart3 size={15} aria-hidden="true" />
                  Sensitivity
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-inspector"
                  aria-selected={rightTab === "inspector"}
                  aria-controls="panel-inspector"
                  className={`tab-btn ${rightTab === "inspector" ? "tab-btn--active" : ""}`}
                  onClick={() => setRightTab("inspector")}
                >
                  <Code2 size={15} aria-hidden="true" />
                  Equations & limits
                </button>
              </div>

              {rightTab === "critic" && (
                <div role="tabpanel" id="panel-critic" aria-labelledby="tab-critic">
                  <CriticPanel
                    critiques={critiques}
                    appliedPatchIds={appliedPatchSet}
                    conflictingPatchIds={conflictingPatchIds}
                    isLoading={isCritiquing}
                    error={criticError}
                    criticModel={telemetry.criticModel}
                    onTogglePatch={handleTogglePatch}
                    onRetryCritique={() => void fetchCritique(baseModel)}
                  />
                </div>
              )}

              {rightTab === "sensitivity" && (
                <div role="tabpanel" id="panel-sensitivity" aria-labelledby="tab-sensitivity">
                  <SensitivityTornado
                    model={activeModel}
                    sensitivity={sensitivity}
                    mode={sensitivityMode}
                    onChangeMode={setSensitivityMode}
                  />
                </div>
              )}

              {rightTab === "inspector" && (
                <div role="tabpanel" id="panel-inspector" aria-labelledby="tab-inspector">
                  <InspectorPanel
                    model={activeModel}
                    telemetry={telemetry}
                    onUpdateStockEquation={(stockId, newEq) => {
                      setBaseModel((prev) => ({
                        ...prev,
                        stocks: prev.stocks.map((s) =>
                          s.id === stockId ? { ...s, equation: newEq } : s
                        ),
                      }));
                    }}
                  />
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
