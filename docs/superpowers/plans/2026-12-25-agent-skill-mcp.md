# ProcuraCost Agent Skill and MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** A skill and a local MCP server that run the model 2.3 comparison inside coding assistants.

**Architecture:** Pure tool functions in `agent/src/tools.ts` over `lib/model-v2` and `lib/research-export.ts`; a thin stdio server in `agent/src/server.ts`; esbuild writes one committed file to `agent/dist/`.

**Tech Stack:** TypeScript, `@modelcontextprotocol/server` 2.x, zod 4, esbuild, Vitest (node).

**Spec:** `docs/superpowers/specs/2026-12-25-agent-skill-mcp-design.md`

## Global Constraints

- `deltaCost` is formal sequential minus adaptive compliant. No winner, ranking or recommendation in any output or skill text.
- Legal waits stay locked. Every run starts from a registered scenario.
- Only public vocabulary (`formalSequential`, `adaptiveCompliant`). English copy is British. No em dashes in prose.
- No import of a legacy module from `agent/`.
- The server writes nothing but protocol messages to stdout and makes no network call.

## Review Focus

1. Contract value changed without competition stress: the result must say it did not affect the difference.
2. A mistyped field, step or role identifier: an error naming the valid ones, never silently ignored.
3. An attempt to edit a locked legal step: refused.
4. A range with low above central or central above high, or a negative number: refused, naming the field.
5. One plain number instead of a range: accepted as a point value.

---

### Task 1: Tool functions

**Files:** Create `agent/src/tools.ts`; test `tests/agent-tools.test.ts`.

**Interfaces (produces):**
- `rangeSchema`: a number, or strict `{low, central, high}`.
- `listScenariosSchema = { scenarioId?, lang? }`, `runSchema = { scenarioId, lang?, contractValue?, dailyCostOfInaction?, roleHourlyRates?: Record<role, range>, competitionStress?: AlternativeId, steps?: Array<{alternative, stepId, activeDays?, queueDays?, roleHours?: Record<role, range>, nonLabourCost?}> }` (all strict zod objects).
- `listScenarios(input): object`, `compare(input): CompareResult`, `decisionRecord(input): string`.
- `buildDraft(input): ScenarioDraft`; an edited value is `{rangeKind: "calibrated", evidenceClass: "user_input", evidenceIds: []}`.
- `CompareResult` keys: `model`, `scenario`, `userInputs: string[]`, `warnings: string[]`, `difference {operation, central, outerEnvelope, pairedCases, signCrossesZero, withoutDelay}`, `alternatives` (elapsedDays, totalCost per alternative), `drivers`, `notMonetised`, `interpretation`.

- [ ] Write failing tests: ten scenarios listed; `compare({scenarioId})` equals `buildDecisionRecordV2(createScenarioDraft(id))` delta for all ten; identical input through `decisionRecord` equals `buildResearchMarkdown`; one test per Review Focus line; no key matching `/winner|recommend|preferred|better/i` in any result.
- [ ] Run `npx vitest run tests/agent-tools.test.ts`: fails, module missing.
- [ ] Implement.
- [ ] Run again: passes. Commit.

### Task 2: Server and bundle

**Files:** Create `agent/src/server.ts`, `scripts/build-mcp.mjs`, `agent/dist/procuracost-mcp.mjs`, `agent/dist/THIRD_PARTY_NOTICES.txt`; test `tests/agent-mcp-bundle.test.ts`; modify `package.json` (`build:mcp`), `eslint.config.mjs` (ignore `agent/dist/**`).

**Interfaces:** `buildMcpBundle(): Promise<string>` exported from `scripts/build-mcp.mjs`; running the script writes the file.

- [ ] Failing tests: committed file equals `buildMcpBundle()`; spawning it over stdio answers `initialize`, lists exactly the three tools, returns a `compare` result, returns `isError` for an unknown scenario; runs from a copy in an empty directory (no `node_modules`).
- [ ] Implement; `npm run build:mcp`; tests pass. Commit.

### Task 3: Skill, plugin manifests, instructions

**Files:** Create `agent/skills/procuracost/SKILL.md`, `agent/.claude-plugin/plugin.json`, `agent/.mcp.json`, `.claude-plugin/marketplace.json`, `agent/README.md`; modify `README.md`, `CLAUDE.md`, `AGENTS.md`; test `tests/agent-skill.test.ts`.

- [ ] Failing tests: skill frontmatter has `name: procuracost` and a description; every tool and input field the skill names exists in the schemas; manifests point at files that exist.
- [ ] Write the files. Verify with `claude plugin validate`, a real plugin install in an isolated config directory, and `codex mcp add` plus `codex mcp list` in an isolated home. Mark anything not verified as such in the README.
- [ ] Run `npm test && npm run recompute && npm run sweep && npm run replicate && npm run build && npm run lint`. Commit and push.
