# ProcuraCost agent skill and local MCP server: design

**Status:** approved by the product owner on 2026-12-25

## Intent

Let technical users and researchers run the model inside the assistant they
already use (Claude Code, Codex, Grok Build) and check the results themselves.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Skill only | Nothing to run, but the assistant could invent figures | Rejected |
| Skill plus local MCP server | Same numbers as the site, no hosting; needs Node | **Chosen** |
| Remote MCP under procuracost.com | No install; adds a backend that receives user figures | Not now |

## Design

- Same repository. One skill, one stdio MCP server that imports `lib/model-v2`.
- Three tools: `list_scenarios` (all scenarios, or one in detail with step and
  role identifiers), `compare`, `decision_record` (the Markdown report the site
  exports, in parts when long because some hosts cut long tool output).
- Inputs that change nothing on their own are reported in `warnings`.
- Overrides, always starting from a registered scenario: contract value, daily
  cost of inaction, role hourly rates, competition stress (as on the site), and
  active days, queue days, role hours and non-labour cost of unlocked steps.
- Edited values are labelled `user_input`, as in the web calculator.
- The server is shipped as one committed, self-contained JavaScript file, so
  installing needs a clone and Node, not `npm install`.
- Claude Code installs it as a plugin from this repository. Codex and Grok Build
  get manual instructions.

## Goals and non-goals

- Goal: identical results to the site for identical inputs.
- Non-goals: hosting, npm publishing, adding or removing steps, amendment cost
  inputs, changing the initiation date, legacy links.
- Anti-goals: naming a winner, recommending a procedure, invented figures,
  silently ignored inputs.
