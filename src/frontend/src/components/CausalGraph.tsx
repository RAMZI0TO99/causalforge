import { useEffect, useMemo, useState } from "react";
import { GitFork } from "lucide-react";
import type { CausalModel, DerivedEdge } from "../../../engine/schema.ts";
import type { DeterministicResult } from "../../../engine/simulator.ts";

interface Props {
  model: CausalModel;
  derivedEdges: DerivedEdge[];
  intervention: DeterministicResult;
  selectedStockId: string;
  onSelectStock: (id: string) => void;
  scrubIndex: number;
}

interface PositionedNode {
  id: string;
  label: string;
  unit: string;
  kind: "stock" | "auxiliary";
  x: number;
  y: number;
  equation: string;
  currentValue?: number;
  fillRatio?: number;
  rateIntensity: number;
}

export function CausalGraph({
  model,
  derivedEdges,
  intervention,
  selectedStockId,
  onSelectStock,
  scrubIndex,
}: Props) {
  const [activeLoopId, setActiveLoopId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);

  // Clear local focus/loop filters whenever switching worlds
  useEffect(() => {
    setActiveLoopId(null);
    setFocusedNodeId(null);
  }, [model.id]);

  const W = 760;
  const H = model.auxiliaries.length > 6 ? 376 : 336;
  const cx = W / 2;
  const cy = H / 2;

  const maxIdx = Math.max(0, intervention.times.length - 1);
  const safeIdx = Math.max(0, Math.min(maxIdx, scrubIndex));
  const currentT = intervention.times[safeIdx] ?? 0;

  const activeLoop = model.feedback_loops.find((l) => l.id === activeLoopId) ?? null;
  const loopNodeSet = useMemo(() => new Set(activeLoop?.nodes ?? []), [activeLoop]);

  const nodes = useMemo<PositionedNode[]>(() => {
    const out: PositionedNode[] = [];
    const stocks = model.stocks;
    const aux = model.auxiliaries; // Render ALL auxiliaries (never silently truncate)

    const rxOuter = aux.length > 0 ? 292 : 235;
    const ryOuter = aux.length > 6 ? 142 : aux.length > 0 ? 124 : 95;
    stocks.forEach((s, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / stocks.length;
      const arr = intervention.series[s.id] ?? [];
      const cur = arr[safeIdx] ?? s.initial;
      const prev = arr[Math.max(0, safeIdx - 1)] ?? cur;
      const next = arr[Math.min(maxIdx, safeIdx + 1)] ?? cur;
      const span = Math.max(
        1e-6,
        (intervention.metrics[s.id]?.peak ?? s.max) - (intervention.metrics[s.id]?.trough ?? s.min)
      );
      const instantSlope = Math.abs(next - prev) / (span * 0.08 + 1e-6);
      const fillRatio = Math.max(0, Math.min(1, (cur - s.min) / Math.max(1e-6, s.max - s.min)));

      out.push({
        id: s.id,
        label: s.label,
        unit: s.unit,
        kind: "stock",
        x: cx + rxOuter * Math.cos(angle),
        y: cy + ryOuter * Math.sin(angle),
        equation: `d(${s.id})/dt = ${s.equation}`,
        currentValue: cur,
        fillRatio,
        rateIntensity: Math.max(0, Math.min(1, instantSlope)),
      });
    });

    // Stagger radius gently when >6 auxiliaries exist so every pill stays readable
    const baseRxInner = aux.length > 6 ? 156 : 142;
    const baseRyInner = aux.length > 6 ? 78 : 64;
    aux.forEach((a, i) => {
      const angle = -Math.PI / 4 + (2 * Math.PI * i) / Math.max(1, aux.length);
      const ringScale = aux.length > 6 && i % 2 === 1 ? 0.68 : 1;
      const arr = intervention.auxSeries[a.id];
      const cur = arr ? arr[safeIdx] : undefined;
      out.push({
        id: a.id,
        label: a.label,
        unit: a.unit,
        kind: "auxiliary",
        x: cx + baseRxInner * ringScale * Math.cos(angle),
        y: cy + baseRyInner * ringScale * Math.sin(angle),
        equation: `${a.id} = ${a.equation}`,
        currentValue: cur,
        rateIntensity: 0.45,
      });
    });

    return out;
  }, [model, intervention, safeIdx, maxIdx, cx, cy]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const visibleEdges = useMemo(
    () =>
      derivedEdges.filter(
        (e) => e.source !== e.target && nodeMap.has(e.source) && nodeMap.has(e.target)
      ),
    [derivedEdges, nodeMap]
  );

  const maxStrength = useMemo(
    () => Math.max(1e-6, ...visibleEdges.map((e) => e.strength)),
    [visibleEdges]
  );

  const pairLookup = useMemo(() => {
    const set = new Set<string>();
    for (const e of visibleEdges) set.add(`${e.source}->${e.target}`);
    return set;
  }, [visibleEdges]);

  const inspectedNode = nodeMap.get(focusedNodeId ?? selectedStockId) ?? nodes[0];

  const isEdgeHighlighted = (e: DerivedEdge) => {
    if (activeLoop) {
      return loopNodeSet.has(e.source) && loopNodeSet.has(e.target);
    }
    if (focusedNodeId) {
      return e.source === focusedNodeId || e.target === focusedNodeId;
    }
    return true;
  };

  const handleNodeActivate = (node: PositionedNode) => {
    setActiveLoopId(null);
    setFocusedNodeId((prev) => (prev === node.id ? null : node.id));
    if (node.kind === "stock") onSelectStock(node.id);
  };

  const isFiltering = activeLoopId !== null || focusedNodeId !== null;

  return (
    <section className="panel" aria-labelledby="graph-heading">
      <div className="panel-header">
        <h2 id="graph-heading" className="panel-title">
          <GitFork size={17} aria-hidden="true" />
          How the system connects
        </h2>
        <span
          className="telemetry-pill"
          title="Causal links and +/- signs are computed deterministically from equation partial derivatives (∂f/∂x)"
        >
          t = {currentT.toFixed(1)} {model.time_unit} · {visibleEdges.length} verified links
        </span>
      </div>

      <div className="loop-chips" role="group" aria-label="Highlight feedback loops">
        <button
          type="button"
          className={`loop-chip ${!isFiltering ? "loop-chip--active" : ""}`}
          aria-pressed={!isFiltering}
          onClick={() => {
            setActiveLoopId(null);
            setFocusedNodeId(null);
          }}
        >
          All links
        </button>
        {model.feedback_loops.map((loop) => {
          const isActive = activeLoopId === loop.id;
          return (
            <button
              key={loop.id}
              type="button"
              className={`loop-chip loop-chip--${loop.type} ${isActive ? "loop-chip--active" : ""}`}
              aria-pressed={isActive}
              onClick={() => {
                setFocusedNodeId(null);
                setActiveLoopId(isActive ? null : loop.id);
              }}
            >
              <span className="mono-num">{loop.id}</span>
              <span>{loop.name}</span>
              <span className="mono-num">({loop.type === "reinforcing" ? "+" : "-"})</span>
            </button>
          );
        })}
        {focusedNodeId && (
          <button
            type="button"
            className="loop-chip loop-chip--active"
            onClick={() => setFocusedNodeId(null)}
          >
            Focused: {nodeMap.get(focusedNodeId)?.label ?? focusedNodeId} ×
          </button>
        )}
      </div>

      {activeLoop && (
        <p className="loop-explanation">
          <strong>
            {activeLoop.id} (
            {activeLoop.type === "reinforcing"
              ? "Reinforcing + · amplifies change"
              : "Balancing - · stabilizes change"}
            ):
          </strong>{" "}
          {activeLoop.explanation}
        </p>
      )}

      <svg
        className="graph-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Causal loop diagram at t=${currentT.toFixed(1)} with ${model.stocks.length} tracked metrics and ${visibleEdges.length} verified links`}
      >
        <defs>
          <marker
            id="arrow-pos"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#C23523" />
          </marker>
          <marker
            id="arrow-neg"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#0D7263" />
          </marker>
          <marker
            id="arrow-neutral"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
          </marker>
        </defs>

        {/* Background click surface clears node/loop focus cleanly */}
        <rect
          x={0}
          y={0}
          width={W}
          height={H}
          fill="transparent"
          onClick={() => {
            setFocusedNodeId(null);
            setActiveLoopId(null);
          }}
        />

        {visibleEdges.map((edge) => {
          const src = nodeMap.get(edge.source)!;
          const dst = nodeMap.get(edge.target)!;
          const dx = dst.x - src.x;
          const dy = dst.y - src.y;
          const dist = Math.hypot(dx, dy) || 1;
          const ux = dx / dist;
          const uy = dy / dist;

          const padStart = src.kind === "stock" ? 56 : 36;
          const padEnd = dst.kind === "stock" ? 60 : 40;
          const sx = src.x + ux * Math.min(padStart, dist * 0.35);
          const sy = src.y + uy * Math.min(padStart, dist * 0.35);
          const ex = dst.x - ux * Math.min(padEnd, dist * 0.35);
          const ey = dst.y - uy * Math.min(padEnd, dist * 0.35);

          const isBidir = pairLookup.has(`${edge.target}->${edge.source}`);
          const curveOffset = isBidir ? 28 : 16;
          const mx = (sx + ex) / 2 - uy * curveOffset;
          const my = (sy + ey) / 2 + ux * curveOffset;

          const lx = 0.25 * sx + 0.5 * mx + 0.25 * ex;
          const ly = 0.25 * sy + 0.5 * my + 0.25 * ey;

          const highlighted = isEdgeHighlighted(edge);
          const color =
            edge.polarity === "+" ? "#C23523" : edge.polarity === "-" ? "#0D7263" : "#64748B";
          const marker =
            edge.polarity === "+"
              ? "url(#arrow-pos)"
              : edge.polarity === "-"
                ? "url(#arrow-neg)"
                : "url(#arrow-neutral)";

          // Scale stroke width by log-normalized partial-derivative strength + instantaneous activity
          const normStrength = Math.min(1, Math.log1p(edge.strength) / Math.log1p(maxStrength));
          const dynamicWidth = highlighted
            ? 1.3 + normStrength * 1.4 + dst.rateIntensity * 0.6
            : 1.05;

          return (
            <g key={`${edge.source}->${edge.target}`} opacity={highlighted ? 0.92 : 0.16}>
              <title>
                {`${src.label} → ${dst.label} (${edge.polarity === "+" ? "moves same way" : edge.polarity === "-" ? "moves opposite way" : "neutral"}): ${edge.rationale}`}
              </title>
              <path
                d={`M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`}
                fill="none"
                stroke={color}
                strokeWidth={dynamicWidth}
                markerEnd={marker}
              />
              <circle cx={lx} cy={ly} r={8.5} fill="#FFFFFF" stroke={color} strokeWidth={1.2} />
              <text
                x={lx}
                y={ly + 3.5}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fontFamily="IBM Plex Mono, monospace"
                fill={color}
              >
                {edge.polarity}
              </text>
            </g>
          );
        })}

        {nodes.map((node) => {
          const isStock = node.kind === "stock";
          const isSelected = node.id === (focusedNodeId ?? selectedStockId);
          const dimmed =
            (activeLoop !== null && !loopNodeSet.has(node.id)) ||
            (focusedNodeId !== null &&
              node.id !== focusedNodeId &&
              !visibleEdges.some(
                (e) =>
                  (e.source === focusedNodeId && e.target === node.id) ||
                  (e.target === focusedNodeId && e.source === node.id)
              ));
          const w = isStock ? 138 : 108;
          const h = isStock ? 52 : 28;
          const shortLabel =
            node.label.length > (isStock ? 18 : 14)
              ? `${node.label.slice(0, isStock ? 16 : 12)}…`
              : node.label;

          return (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              opacity={dimmed ? 0.3 : 1}
              style={{ cursor: "pointer" }}
              role="button"
              tabIndex={0}
              aria-label={`${node.label} (${isStock ? "tracked metric" : "derived rate"})`}
              onClick={(e) => {
                e.stopPropagation();
                handleNodeActivate(node);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleNodeActivate(node);
                }
              }}
            >
              <title>
                {`${node.label} (${node.unit})${node.fillRatio !== undefined ? ` — ${Math.round(node.fillRatio * 100)}% of cap` : ""}\n${node.equation}`}
              </title>
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                rx={isStock ? 7 : 14}
                fill={isStock ? "#FFFFFF" : "#EAF0F7"}
                stroke={isSelected ? "#2355D6" : isStock ? "#0F1B2D" : "#8DA2BF"}
                strokeWidth={isSelected ? 2.4 : isStock ? 1.5 : 1.1}
              />
              {isStock && node.fillRatio !== undefined && (
                <>
                  <rect
                    x={-w / 2 + 8}
                    y={h / 2 - 8}
                    width={w - 16}
                    height={4}
                    rx={2}
                    fill="#E2EAF4"
                  />
                  <rect
                    x={-w / 2 + 8}
                    y={h / 2 - 8}
                    width={Math.max(2, (w - 16) * node.fillRatio)}
                    height={4}
                    rx={2}
                    fill={node.fillRatio > 0.92 || node.fillRatio < 0.06 ? "#C23523" : "#2355D6"}
                  />
                </>
              )}
              <text
                x={0}
                y={isStock ? -7 : 4}
                textAnchor="middle"
                fontSize={isStock ? "11.5" : "10"}
                fontWeight={isStock ? "600" : "500"}
                fill="#0F1B2D"
              >
                {shortLabel}
              </text>
              {isStock && node.currentValue !== undefined && (
                <text
                  x={0}
                  y={10}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#2355D6"
                >
                  {node.currentValue.toFixed(1)} {node.unit}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div className="graph-legend">
        <span>Box = Tracked metric (bar = % of cap)</span>
        <span>·</span>
        <span>Pill = Derived rate</span>
        <span>·</span>
        <span style={{ color: "var(--accent-crimson)", fontWeight: 600 }}>(+) Moves same way</span>
        <span>·</span>
        <span style={{ color: "var(--accent-viridian)", fontWeight: 600 }}>(-) Moves opposite way</span>
        <span>·</span>
        <span>Click any node to isolate its links</span>
      </div>

      {inspectedNode && (
        <div className="node-detail-bar">
          <div>
            <strong>{inspectedNode.label}</strong>{" "}
            <span className="mono-num" style={{ color: "var(--ink-muted)" }}>
              ({inspectedNode.kind === "stock" ? "tracked metric" : "derived rate"},{" "}
              {inspectedNode.unit}
              {inspectedNode.currentValue !== undefined
                ? `, at t=${currentT.toFixed(1)}: ${inspectedNode.currentValue.toFixed(2)}`
                : ""}
              )
            </span>
          </div>
          <code className="eq-code">{inspectedNode.equation}</code>
        </div>
      )}
    </section>
  );
}
