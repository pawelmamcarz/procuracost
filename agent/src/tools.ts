import { z } from "zod";

import { agentToolT, modelV2T, researchExportV2T, type Lang } from "../../lib/i18n";
import type { CalibratedValue } from "../../lib/model-v2/calibrated-value";
import { assertValidCalibratedValue } from "../../lib/model-v2/calibrated-value";
import {
  buildDecisionRecordV2,
  centralDelaySensitivity,
  centralDifferenceWithoutDelay,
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
  .union([
    z.number(),
    z.strictObject({ low: z.number(), central: z.number(), high: z.number() }),
  ])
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
  dailyCostOfInaction: range.optional().describe("PLN per day of delay"),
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

function applyInput(input: RunInput): { draft: ScenarioDraft; userInputs: string[] } {
  const draft = createScenarioDraft(scenarioId(input.scenarioId));
  const userInputs: string[] = [];

  if (input.contractValue !== undefined) {
    draft.economicAssumptions.contractValue = userValue(input.contractValue, "contractValue");
    userInputs.push("contractValue");
  }
  if (input.dailyCostOfInaction !== undefined) {
    const value = userValue(input.dailyCostOfInaction, "dailyCostOfInaction");
    draft.economicAssumptions.dailyCostOfInaction = value;
    draft.dailyCostOfInaction = structuredClone(value);
    userInputs.push("dailyCostOfInaction");
  }
  for (const [roleId, rate] of Object.entries(input.roleHourlyRates ?? {})) {
    assertRole(draft, roleId);
    draft.roleHourlyRates[roleId] = userValue(rate, `roleHourlyRates.${roleId}`);
    userInputs.push(`roleHourlyRates.${roleId}`);
  }
  if (input.competitionStress !== undefined) {
    draft.economicAssumptions = selectCompetitionDisadvantagedAlternative(
      draft.economicAssumptions,
      input.competitionStress
    );
    userInputs.push("competitionStress");
  }

  const edited = new Set<string>();
  for (const edit of input.steps ?? []) {
    const { alternative: side, stepId, roleHours, ...values } = edit;
    const steps = draft.alternatives[side].workflowDesign.steps;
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

    const changes = Object.entries(values).filter(([, value]) => value !== undefined);
    const roles = Object.entries(roleHours ?? {});
    if (changes.length === 0 && roles.length === 0) {
      throw new Error(`Step "${stepId}" has nothing to change`);
    }
    for (const [field, value] of changes) {
      const path = `steps.${stepId}.${field}`;
      step[field as keyof typeof values] = userValue(value as RangeInput, path);
      userInputs.push(path);
    }
    for (const [roleId, hours] of roles) {
      assertRole(draft, roleId);
      const path = `steps.${stepId}.roleHours.${roleId}`;
      step.roleHours[roleId] = userValue(hours, path);
      userInputs.push(path);
    }
  }

  return { draft, userInputs };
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
  const { draft, userInputs } = applyInput(input);
  const record = buildDecisionRecordV2(draft);
  const copy = agentToolT[input.lang];
  const exportCopy = researchExportV2T[input.lang];
  const driverLabels = exportCopy.drivers as Record<string, string>;
  const { low, high } = record.comparison.deltaCostOuterEnvelope;

  const warnings: string[] = [];
  if (input.contractValue !== undefined && !record.assumptions.pathCompetitionDiffers) {
    warnings.push(copy.contractValueWithoutStress);
  }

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
      initiatedOn: draft.context.initiatedOn,
      boundaryId: draft.context.boundaryId,
      procedureFamilyId: draft.context.procedureFamilyId,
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

export function decisionRecord(raw: unknown): string {
  const input = runSchema.parse(raw);
  const { draft } = applyInput(input);
  return buildResearchMarkdown(buildDecisionRecordV2(draft), input.lang);
}
