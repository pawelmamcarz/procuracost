import { describe, expect, it } from "vitest";

import { compare, decisionRecord, listScenarios } from "../agent/src/tools";
import { buildDecisionRecordV2 } from "../lib/model-v2/decision-record";
import { SCENARIO_V2_IDS, createScenarioDraft } from "../lib/model-v2/scenarios";
import { buildResearchMarkdown } from "../lib/research-export";

const PRIVATE = "discovery_solution_codesign";
const PUBLIC = "public_it_open_with_market_consultation";

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)]);
}

function fullRecord(input: object): string {
  const first = decisionRecord(input);
  const rest = Array.from({ length: first.parts - 1 }, (_, index) =>
    decisionRecord({ ...input, part: index + 2 }).markdown
  );
  return [first.markdown, ...rest].join("");
}

function steps(scenarioId: string) {
  const detail = listScenarios({ scenarioId });
  if (!("alternatives" in detail)) throw new Error("expected scenario detail");
  return detail.alternatives;
}

describe("agent tools", () => {
  it("lists all ten registered scenarios", () => {
    const list = listScenarios({ lang: "en" });
    if (!("scenarios" in list)) throw new Error("expected a list");
    expect(list.scenarios.map(({ id }) => id)).toEqual([...SCENARIO_V2_IDS]);
    for (const scenario of list.scenarios) expect(scenario.name).toBeTruthy();
  });

  it("describes one scenario with its step and role identifiers", () => {
    const detail = listScenarios({ scenarioId: PUBLIC });
    if (!("alternatives" in detail)) throw new Error("expected scenario detail");
    const draft = createScenarioDraft(PUBLIC);
    expect(Object.keys(detail.roleHourlyRates)).toEqual(
      Object.keys(draft.roleHourlyRates)
    );
    expect(detail.alternatives.formalSequential.map(({ id }) => id)).toEqual(
      draft.alternatives.formalSequential.workflowDesign.steps.map(({ id }) => id)
    );
    expect(detail.alternatives.formalSequential.some(({ locked }) => locked)).toBe(true);
  });

  it.each(SCENARIO_V2_IDS)("matches the model for %s", (scenarioId) => {
    const record = buildDecisionRecordV2(createScenarioDraft(scenarioId));
    const result = compare({ scenarioId });
    expect(result.difference.central).toBe(record.comparison.deltaCost);
    expect(result.difference.outerEnvelope).toEqual(record.comparison.deltaCostOuterEnvelope);
    expect(result.userInputs).toEqual([]);
  });

  it("returns the same Markdown report as the site export", () => {
    expect(fullRecord({ scenarioId: PRIVATE, lang: "en" })).toBe(
      buildResearchMarkdown(buildDecisionRecordV2(createScenarioDraft(PRIVATE)), "en")
    );
  });

  it.each(SCENARIO_V2_IDS)("splits the %s record into parts hosts do not cut", (scenarioId) => {
    for (const lang of ["pl", "en"] as const) {
      const { parts } = decisionRecord({ scenarioId, lang });
      for (let part = 1; part <= parts; part += 1) {
        const { markdown } = decisionRecord({ scenarioId, lang, part });
        expect(Buffer.byteLength(markdown)).toBeLessThanOrEqual(30_000);
        expect(markdown.endsWith("\n") || part === parts).toBe(true);
      }
      expect(fullRecord({ scenarioId, lang })).toBe(
        buildResearchMarkdown(buildDecisionRecordV2(createScenarioDraft(scenarioId)), lang)
      );
    }
  });

  it("keeps a part and a long warnings block inside one output", () => {
    const detail = steps(PUBLIC);
    const resent = (["formalSequential", "adaptiveCompliant"] as const).flatMap((alternative) =>
      detail[alternative]
        .filter(({ locked }) => !locked)
        .map((step) => ({
          alternative,
          stepId: step.id,
          activeDays: step.activeDays,
          queueDays: step.queueDays,
          nonLabourCost: step.nonLabourCost,
          roleHours: step.roleHours,
        }))
    );
    const input = { scenarioId: PUBLIC, steps: resent };
    const { parts } = decisionRecord(input);
    for (let part = 1; part <= parts; part += 1) {
      const { markdown, notes } = decisionRecord({ ...input, part });
      expect(Buffer.byteLength(markdown + notes.join("\n"))).toBeLessThanOrEqual(30_500);
    }
  });

  it("refuses a part that does not exist, and part on compare", () => {
    expect(() => decisionRecord({ scenarioId: PRIVATE, part: 99 })).toThrow(/part 99/);
    expect(() => compare({ scenarioId: PRIVATE, part: 1 })).toThrow(/part/);
  });

  it("warns that contract value alone does not move the difference", () => {
    const base = compare({ scenarioId: PRIVATE, lang: "en" });
    const changed = compare({ scenarioId: PRIVATE, lang: "en", contractValue: 400_000 });
    expect(changed.difference.central).toBe(base.difference.central);
    expect(changed.warnings.join(" ")).toMatch(/did not affect the difference/);
  });

  it("applies the competition stress to the contract value", () => {
    const base = compare({ scenarioId: PRIVATE, contractValue: 400_000 });
    const stressed = compare({
      scenarioId: PRIVATE,
      contractValue: 400_000,
      competitionStress: "formalSequential",
    });
    expect(stressed.difference.central - base.difference.central).toBeCloseTo(24_000, 4);
    expect(stressed.warnings).toEqual([]);
  });

  it("labels edited values as user input in the report", () => {
    const step = steps(PRIVATE).formalSequential.find(({ locked }) => !locked)!;
    const result = compare({
      scenarioId: PRIVATE,
      dailyCostOfInaction: { low: 1_000, central: 2_000, high: 3_000 },
      roleHourlyRates: { buyer: 500 },
      steps: [{ alternative: "formalSequential", stepId: step.id, activeDays: 40 }],
    });
    expect(result.userInputs).toEqual([
      "dailyCostOfInaction",
      "roleHourlyRates.buyer",
      `steps.formalSequential.${step.id}.activeDays`,
    ]);
    expect(
      fullRecord({ scenarioId: PRIVATE, lang: "en", dailyCostOfInaction: 2_000 })
    ).toMatch(/Daily cost of delay.*User-supplied input/);
  });

  it("warns when a role rate or step edit changes nothing", () => {
    const rates = compare({
      scenarioId: "catalog_calloff_control",
      lang: "en",
      roleHourlyRates: { lawyer: 100_000, requestor: 1 },
    });
    expect(rates.warnings.join(" ")).toContain("roleHourlyRates.lawyer");
    expect(rates.warnings.join(" ")).not.toContain("roleHourlyRates.requestor");
  });

  it("does not warn about values that do change the result", () => {
    const result = compare({
      scenarioId: PRIVATE,
      dailyCostOfInaction: 2_000,
      roleHourlyRates: { buyer: 500 },
      contractValue: 400_000,
      competitionStress: "adaptiveCompliant",
    });
    expect(result.warnings).toEqual([]);
  });

  it("says which side a shared step was edited on", () => {
    const { formalSequential, adaptiveCompliant } = steps(PRIVATE);
    const shared = formalSequential.find(
      (step) => !step.locked && adaptiveCompliant.some(({ id }) => id === step.id)
    )!;
    const result = compare({
      scenarioId: PRIVATE,
      steps: [
        { alternative: "formalSequential", stepId: shared.id, activeDays: 30 },
        { alternative: "adaptiveCompliant", stepId: shared.id, activeDays: 30 },
      ],
    });
    expect(result.userInputs).toEqual([
      `steps.formalSequential.${shared.id}.activeDays`,
      `steps.adaptiveCompliant.${shared.id}.activeDays`,
    ]);
  });

  it("carries the same warnings with the full record", () => {
    const input = { scenarioId: PRIVATE, lang: "en", contractValue: 999_999_999 } as const;
    expect(decisionRecord(input).warnings).toEqual(compare(input).warnings);
    expect(decisionRecord(input).warnings).toHaveLength(1);
  });

  it("says which three numbers a range needs", () => {
    expect(() => compare({ scenarioId: PRIVATE, contractValue: { low: 1, high: 2 } })).toThrow(
      /low, central, high/
    );
  });

  it("does not claim edited step data came from the scenario", () => {
    expect(compare({ scenarioId: PRIVATE, lang: "en" }).interpretation).toMatch(
      /not listed in userInputs/
    );
  });

  it("refuses a mistyped field instead of ignoring it", () => {
    expect(() => compare({ scenarioId: PRIVATE, contractvalue: 1 })).toThrow(/contractvalue/);
  });

  it("names the valid identifiers for an unknown step or role", () => {
    expect(() =>
      compare({
        scenarioId: PRIVATE,
        steps: [{ alternative: "formalSequential", stepId: "nope", activeDays: 1 }],
      })
    ).toThrow(new RegExp(steps(PRIVATE).formalSequential[0].id));
    expect(() => compare({ scenarioId: PRIVATE, roleHourlyRates: { intern: 1 } })).toThrow(
      /intern.*requestor/s
    );
    expect(() => compare({ scenarioId: "nope" })).toThrow(new RegExp(PRIVATE));
  });

  it("refuses to edit a locked legal step", () => {
    const locked = steps(PUBLIC).formalSequential.find((step) => step.locked)!;
    expect(() =>
      compare({
        scenarioId: PUBLIC,
        steps: [{ alternative: "formalSequential", stepId: locked.id, queueDays: 0 }],
      })
    ).toThrow(/locked/i);
  });

  it("refuses repeated or empty step edits", () => {
    const stepId = steps(PRIVATE).formalSequential[0].id;
    const edit = { alternative: "formalSequential", stepId, activeDays: 1 } as const;
    expect(() => compare({ scenarioId: PRIVATE, steps: [edit, edit] })).toThrow(/more than once/);
    expect(() =>
      compare({ scenarioId: PRIVATE, steps: [{ alternative: "formalSequential", stepId }] })
    ).toThrow(/nothing to change/);
  });

  it("refuses unordered ranges and negative numbers, naming the field", () => {
    expect(() =>
      compare({ scenarioId: PRIVATE, contractValue: { low: 3, central: 2, high: 4 } })
    ).toThrow(/contractValue/);
    expect(() => compare({ scenarioId: PRIVATE, dailyCostOfInaction: -1 })).toThrow(
      /dailyCostOfInaction/
    );
  });

  it("never names a winner", () => {
    for (const scenarioId of SCENARIO_V2_IDS) {
      expect(keysOf(compare({ scenarioId })).join(" ")).not.toMatch(
        /winner|recommend|preferred|better/i
      );
    }
  });
});
