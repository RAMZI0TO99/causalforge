import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type ArchivedCase = {
  id: string;
  passedExpectation: boolean;
  actualOutcome: string;
  verifiedPatches?: number;
};

type ArchivedEvaluation = {
  totalCases: number;
  passedExpectations: number;
  totalVerifiedPatches: number;
  results: ArchivedCase[];
};

const evidencePath = fileURLToPath(new URL("../evals/latest_results.json", import.meta.url));

describe("archived portfolio evidence", () => {
  it("keeps the benchmark summary consistent with its case rows", () => {
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as ArchivedEvaluation;

    expect(evidence.results).toHaveLength(evidence.totalCases);
    expect(evidence.passedExpectations).toBe(
      evidence.results.filter((item) => item.passedExpectation).length
    );
    expect(evidence.totalVerifiedPatches).toBe(
      evidence.results.reduce((total, item) => total + (item.verifiedPatches ?? 0), 0)
    );
    expect(evidence.results.find((item) => item.id === "C-03")).toMatchObject({
      actualOutcome: "failed",
      passedExpectation: false,
    });
  });
});
