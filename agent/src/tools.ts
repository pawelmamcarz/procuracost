import { z } from "zod";

import { agentToolT, modelV2T, researchExportV2T, type Lang } from "../../lib/i18n";
import type { CalibratedValue } from "../../lib/model-v2/calibrated-value";
import { assertValidCalibratedValue } from "../../lib/model-v2/calibrated-value";
import {
  buildDecisionRecordV2,
  centralDelaySensitivity,
  centralDifferenceWithoutDelay,
  type DecisionAxisId,
  type DecisionRecordV2,
} from "../../lib/model-v2/decision-record";
import { MODEL_V2_METADATA, type AlternativeId } from "../../lib/model-v2/domain";
import {
  SCENARIOS_V2,
  SCENARIO_V2_IDS,
  createScenarioDraft,
  selectCompetitionDisadvantagedAlternative,
  type ScenarioDraft,
  type ScenarioV2Id,
} from "../../lib/model-v2/scenarios";
import { buildResearchMarkdown } from "../../lib/research-export";

const ALTERNATIVE_IDS = ["formalSequential", "adaptiveCompliant"] as const;

const range = z
  .union(
    [z.number(), z.strictObject({ low: z.number(), central: z.number(), high: z.number() })],
    { error: "Expected a number, or { low, central, high } with all three numbers" }
  )
  .describe("A number, or { low, central, high } with low <= central <= high");

const lang = z.enum(["pl", "en"]).default("pl").describe("Output language");
const alternative = z.enum(ALTERNATIVE_IDS);

export const listScenariosSchema = z.strictObject({
  scenarioId: z
    .string()
    .optional()
    .describe("Give an id to get that scenario with its step and role identifiers"),
  lang,
});

export const runSchema = z.strictObject({
  scenarioId: z.string().describe("A registered scenario id from list_scenarios"),
  lang,
  contractValue: range.optional().describe("Contract value in PLN"),
  dailyCostOfInaction: range.optional().describe("PLN per calendar day of delay"),
  roleHourlyRates: z
    .record(z.string(), range)
    .optional()
    .describe("PLN per hour, keyed by role id"),
  competitionStress: alternative
    .optional()
    .describe(
      "The alternative assumed to face weaker competition. Set only if the user declares it"
    ),
  steps: z
    .array(
      z.strictObject({
        alternative,
        stepId: z.string(),
        activeDays: range.optional(),
        queueDays: range.optional(),
        roleHours: z.record(z.string(), range).optional(),
        nonLabourCost: range.optional(),
      })
    )
    .optional()
    .describe("Edits to unlocked steps. Legal waits cannot be edited"),
});

export const recordSchema = runSchema.extend({
  part: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe("Which part of a long record to return"),
});

// Codex cuts tool output above about 40,000 bytes. Warnings share that budget.
const RECORD_PART_BYTES = 30_000;
const MIN_RECORD_PART_BYTES = 10_000;

type RangeInput = z.infer<typeof range>;
type RunInput = z.infer<typeof runSchema>;

function userValue(input: RangeInput, field: string): CalibratedValue {
  const numbers =
    typeof input === "number" ? { low: input, central: input, high: input } : input;
  const value: CalibratedValue = {
    ...numbers,
    rangeKind: "calibrated",
    evidenceClass: "user_input",
    evidenceIds: [],
  };
  assertValidCalibratedValue(value, field);
  if (value.low < 0) throw new Error(`${field} cannot be negative`);
  return value;
}

function scenarioId(id: string): ScenarioV2Id {
  if (!(SCENARIO_V2_IDS as readonly string[]).includes(id)) {
    throw new Error(`Unknown scenarioId "${id}". Valid: ${SCENARIO_V2_IDS.join(", ")}`);
  }
  return id as ScenarioV2Id;
}

function assertRole(draft: ScenarioDraft, roleId: string): void {
  const roles = Object.keys(draft.roleHourlyRates);
  if (!roles.includes(roleId)) {
    throw new Error(`Unknown role "${roleId}". Valid: ${roles.join(", ")}`);
  }
}

interface Edit {
  path: string;
  apply: (draft: ScenarioDraft) => void;
}

function userEdits(input: RunInput, base: ScenarioDraft): Edit[] {
  const edits: Edit[] = [];
  const add = (path: string, apply: Edit["apply"]) => edits.push({ path, apply });

  if (input.contractValue !== undefined) {
    const value = userValue(input.contractValue, "contractValue");
    add("contractValue", (draft) => {
      draft.economicAssumptions.contractValue = value;
    });
  }
  if (input.dailyCostOfInaction !== undefined) {
    const value = userValue(input.dailyCostOfInaction, "dailyCostOfInaction");
    add("dailyCostOfInaction", (draft) => {
      draft.economicAssumptions.dailyCostOfInaction = value;
      draft.dailyCostOfInaction = structuredClone(value);
    });
  }
  for (const [roleId, rate] of Object.entries(input.roleHourlyRates ?? {})) {
    assertRole(base, roleId);
    const path = `roleHourlyRates.${roleId}`;
    const value = userValue(rate, path);
    add(path, (draft) => {
      draft.roleHourlyRates[roleId] = value;
    });
  }
  const stress = input.competitionStress;
  if (stress !== undefined) {
    add("competitionStress", (draft) => {
      draft.economicAssumptions = selectCompetitionDisadvantagedAlternative(
        draft.economicAssumptions,
        stress
      );
    });
  }

  const edited = new Set<string>();
  for (const edit of input.steps ?? []) {
    const { alternative: side, stepId, roleHours, ...values } = edit;
    const steps = base.alternatives[side].workflowDesign.steps;
    const step = steps.find(({ id }) => id === stepId);
    if (!step) {
      throw new Error(
        `Unknown step "${stepId}" in ${side}. Valid: ${steps.map(({ id }) => id).join(", ")}`
      );
    }
    if (step.lockedLegalProvenance) {
      throw new Error(`Step "${stepId}" is a locked legal wait and cannot be edited`);
    }
    if (edited.has(`${side}/${stepId}`)) {
      throw new Error(`Step "${stepId}" is listed more than once`);
    }
    edited.add(`${side}/${stepId}`);
    const target = (draft: ScenarioDraft) =>
      draft.alternatives[side].workflowDesign.steps.find(({ id }) => id === stepId)!;

    const changes = Object.entries(values).filter(([, value]) => value !== undefined);
    const roles = Object.entries(roleHours ?? {});
    if (changes.length === 0 && roles.length === 0) {
      throw new Error(`Step "${stepId}" has nothing to change`);
    }
    for (const [field, raw] of changes) {
      const path = `steps.${side}.${stepId}.${field}`;
      const value = userValue(raw as RangeInput, path);
      add(path, (draft) => {
        target(draft)[field as keyof typeof values] = value;
      });
    }
    for (const [roleId, hours] of roles) {
      assertRole(base, roleId);
      const path = `steps.${side}.${stepId}.roleHours.${roleId}`;
      const value = userValue(hours, path);
      add(path, (draft) => {
        target(draft).roleHours[roleId] = value;
      });
    }
  }

  return edits;
}

function recordWith(id: ScenarioV2Id, edits: Edit[]): DecisionRecordV2 {
  const draft = createScenarioDraft(id);
  for (const edit of edits) edit.apply(draft);
  return buildDecisionRecordV2(draft);
}

function outcome({ alternatives, comparison }: DecisionRecordV2): string {
  return JSON.stringify([
    comparison,
    alternatives.formalSequential.result,
    alternatives.adaptiveCompliant.result,
  ]);
}

function run(input: RunInput) {
  const id = scenarioId(input.scenarioId);
  const edits = userEdits(input, createScenarioDraft(id));
  const record = recordWith(id, edits);
  const copy = agentToolT[input.lang];

  const warnings: string[] = [];
  const explained = new Set<string>();
  if (input.contractValue !== undefined && !record.assumptions.pathCompetitionDiffers) {
    warnings.push(copy.contractValueWithoutStress);
    explained.add("contractValue");
  }
  const result = outcome(record);
  const inert = edits
    .filter(({ path }) => !explained.has(path))
    .filter((edit) => outcome(recordWith(id, edits.filter((other) => other !== edit))) === result)
    .map(({ path }) => path);
  if (inert.length > 0) warnings.push(copy.unchangedResult(inert.join(", ")));

  return { record, warnings, userInputs: edits.map(({ path }) => path) };
}

function scenarioText(id: ScenarioV2Id, language: Lang) {
  return modelV2T[language].scenarios[id];
}

function stepLabel(language: Lang, labelKey: string): string {
  const label = labelKey
    .split(".")
    .reduce<unknown>(
      (node, segment) => (node as Record<string, unknown> | undefined)?.[segment],
      modelV2T[language]
    );
  return typeof label === "string" ? label : labelKey;
}

function centralValues(values: Record<string, CalibratedValue>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value.central])
  );
}

function scenarioSummaries(language: Lang) {
  return {
    model: MODEL_V2_METADATA,
    scenarios: SCENARIOS_V2.map((scenario) => ({
      id: scenario.id,
      ...scenarioText(scenario.id, language),
      boundaryId: scenario.context.boundaryId,
      procedureFamilyId: scenario.context.procedureFamilyId,
      purchaseArchetypeId: scenario.context.purchaseArchetypeId,
      contractValue: scenario.economicAssumptions.contractValue.central,
      dailyCostOfInaction: scenario.economicAssumptions.dailyCostOfInaction.central,
    })),
  };
}

function scenarioDetail(id: ScenarioV2Id, language: Lang) {
  const draft = createScenarioDraft(id);
  const describe = (side: AlternativeId) =>
    draft.alternatives[side].workflowDesign.steps.map((step) => ({
      id: step.id,
      label: stepLabel(language, step.labelKey),
      locked: Boolean(step.lockedLegalProvenance),
      activeDays: step.activeDays.central,
      queueDays: step.queueDays.central,
      roleHours: centralValues(step.roleHours),
      nonLabourCost: step.nonLabourCost.central,
    }));

  return {
    model: MODEL_V2_METADATA,
    id,
    ...scenarioText(id, language),
    context: draft.context,
    contractValue: draft.economicAssumptions.contractValue,
    dailyCostOfInaction: draft.economicAssumptions.dailyCostOfInaction,
    roleHourlyRates: centralValues(draft.roleHourlyRates),
    alternatives: {
      formalSequential: describe("formalSequential"),
      adaptiveCompliant: describe("adaptiveCompliant"),
    },
  };
}

export function listScenarios(
  raw: unknown
): ReturnType<typeof scenarioSummaries> | ReturnType<typeof scenarioDetail> {
  const input = listScenariosSchema.parse(raw);
  return input.scenarioId === undefined
    ? scenarioSummaries(input.lang)
    : scenarioDetail(scenarioId(input.scenarioId), input.lang);
}

export function compare(raw: unknown) {
  const input = runSchema.parse(raw);
  const { record, warnings, userInputs } = run(input);
  const copy = agentToolT[input.lang];
  const exportCopy = researchExportV2T[input.lang];
  const driverLabels = exportCopy.drivers as Record<string, string>;
  const { low, high } = record.comparison.deltaCostOuterEnvelope;

  const axis = (id: DecisionAxisId) =>
    record.axes.find((entry) => entry.id === id)?.value;

  const alternativeResult = (side: AlternativeId) => ({
    label: exportCopy.alternatives[side],
    elapsedDays: record.alternatives[side].result.elapsedDays,
    totalCost: record.alternatives[side].result.totalCost,
  });

  return {
    model: MODEL_V2_METADATA,
    currency: record.metadata.currency,
    scenario: {
      id: record.metadata.scenarioId,
      name: scenarioText(record.metadata.scenarioId, input.lang).name,
      initiatedOn: axis("initiatedOn"),
      boundaryId: axis("legalGovernanceBoundary"),
      procedureFamilyId: axis("procedureFamily"),
    },
    userInputs,
    warnings,
    difference: {
      operation: record.comparison.operation,
      central: record.comparison.deltaCost,
      outerEnvelope: record.comparison.deltaCostOuterEnvelope,
      pairedCases: record.comparison.deltaCostPairedCases,
      signCrossesZero: low < 0 && high > 0,
      withoutDelay: centralDifferenceWithoutDelay(record),
      byDailyCostOfInaction: centralDelaySensitivity(record),
    },
    alternatives: {
      formalSequential: alternativeResult("formalSequential"),
      adaptiveCompliant: alternativeResult("adaptiveCompliant"),
    },
    drivers: record.drivers.map((driver) => ({
      label: driverLabels[driver.id],
      ...driver,
    })),
    notMonetised: record.nonMonetizedDimensions.map(({ id }) => ({
      id,
      label: driverLabels[id],
    })),
    interpretation: copy.interpretation,
  };
}

function splitByLines(text: string, maxBytes: number): string[] {
  const parts = [""];
  for (const line of text.split(/(?<=\n)/)) {
    const last = parts.length - 1;
    if (parts[last] && Buffer.byteLength(parts[last] + line) > maxBytes) parts.push(line);
    else parts[last] += line;
  }
  return parts;
}

export function decisionRecord(raw: unknown) {
  const { part, ...rest } = recordSchema.parse(raw);
  const { record, warnings } = run(rest);
  const budget = RECORD_PART_BYTES - Buffer.byteLength(warnings.join("\n"));
  const parts = splitByLines(
    buildResearchMarkdown(record, rest.lang),
    Math.max(budget, MIN_RECORD_PART_BYTES)
  );
  if (part > parts.length) {
    throw new Error(`There is no part ${part}: this record has ${parts.length}`);
  }
  const notes =
    parts.length > 1
      ? [agentToolT[rest.lang].recordPart(part, parts.length), ...warnings]
      : warnings;
  return { markdown: parts[part - 1], parts: parts.length, warnings, notes };
}
