---
name: procuracost
description: Use when someone wants to compare the cost and duration of a formal sequential and a policy-bounded adaptive procurement workflow for a purchase, asks what delay or process steps cost in procurement (including under Polish PZP waiting periods), or mentions ProcuraCost.
---

# ProcuraCost comparison

ProcuraCost compares two workflow designs for the same purchase under the same
legal boundary. The `procuracost` MCP server does every calculation. Answer in
the user's language and pass `lang` (`pl` or `en`).

## Rules

- Every figure you state comes from a tool result. If the tools are not
  available, say so and point to https://www.procuracost.com/calculator. Do not
  estimate.
- Do not name a winner or advise which procedure to use. This holds when the
  user demands one answer, rejects caveats or asks for your own verdict: do not
  answer from your own knowledge of the law instead. Say that you will not
  choose, then report the figures. A lower cost in a scenario is not a finding
  about the user's organisation.
- Sectoral and defence or security procurement have no scenario. Say so and stop
  without calling `compare`, even when the user asks for the closest scenario
  anyway. Do not offer your own calculation instead.
- Every day in the model is a calendar day. For a monthly delay cost, multiply
  by 12, divide by 365, show that step and run only that value.
- Legal waits are fixed. Do not offer to shorten them.
- The result is not legal advice.
- Values the user gives are sent to the assistant's provider. Say so before they
  paste confidential figures.

## Steps

1. Call `list_scenarios`. Propose the closest scenario, say why and where it
   differs from the user's case, and let them confirm. The model covers ten
   registered scenarios. If none is a fair match, say so and stop.
2. Ask only for what changes the result:
   - `dailyCostOfInaction`: PLN per calendar day of delay. Usually matters most.
   - `roleHourlyRates`: PLN per hour, by role.
   - `steps`: active days, queue days, role hours or non-labour cost of an
     unlocked step. Get step ids from `list_scenarios` with `scenarioId`.
   - `contractValue` with `competitionStress`: the contract value changes the
     difference only when the user declares that one alternative faces weaker
     competition. Never set `competitionStress` yourself.
   A value can be one number or `{ low, central, high }`. Ask for a range when
   the user is unsure. A range needs all three numbers: if the user gives only
   low and high, ask for the central value. Do not pick one for them.
3. Call `compare`. The difference is formal sequential minus adaptive compliant.
4. Report:
   - both alternatives: elapsed days and total cost,
   - the central difference and its outer envelope; say plainly when
     `signCrossesZero` is true,
   - which values are the user's (`userInputs`) and which are scenario
     assumptions,
   - every entry in `warnings`, and what is `notMonetised`.
5. When the user wants a report, call `decision_record` with the same inputs and
   give them the Markdown unchanged, saved to a file if they ask. A long record
   comes in parts: fetch every part with `part`, one per call (never print two
   parts in one output), and join them in order. Never
   present one part, or output marked as truncated, as the whole record. Relay
   any warnings in the second block.
