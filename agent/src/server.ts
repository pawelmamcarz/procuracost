import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { MODEL_V2_METADATA } from "../../lib/model-v2/domain";
import {
  compare,
  decisionRecord,
  listScenarios,
  listScenariosSchema,
  recordSchema,
  runSchema,
} from "./tools";

const text = (...values: string[]) => ({
  content: values.map((value) => ({ type: "text" as const, text: value })),
});
const annotations = { readOnlyHint: true, openWorldHint: false };

serveStdio(() => {
  const server = new McpServer({
    name: "procuracost",
    version: MODEL_V2_METADATA.modelVersion,
  });

  server.registerTool(
    "list_scenarios",
    {
      description:
        "List the registered ProcuraCost purchase scenarios. With scenarioId, return that scenario's assumptions, role ids and step ids (needed before editing steps).",
      inputSchema: listScenariosSchema,
      annotations,
    },
    async (input) => text(JSON.stringify(listScenarios(input)))
  );

  server.registerTool(
    "compare",
    {
      description:
        "Compare the formal sequential and adaptive compliant workflow designs for a registered scenario, optionally with the user's own values. Difference = formal sequential minus adaptive compliant, in PLN. Report ranges and warnings; never name a winner or advise a procedure.",
      inputSchema: runSchema,
      annotations,
    },
    async (input) => text(JSON.stringify(compare(input)))
  );

  server.registerTool(
    "decision_record",
    {
      description:
        "Full auditable Markdown record for the same inputs as compare: assumptions, evidence, legal provenance and what is not monetised. Long records come in parts: a second block says how many and holds warnings. Fetch every part, one per call (never print two parts in one output), and join them in order. Call it when the user asks for the record or a report.",
      inputSchema: recordSchema,
      annotations,
    },
    async (input) => {
      const { markdown, notes } = decisionRecord(input);
      return text(markdown, ...(notes.length ? [notes.join("\n")] : []));
    }
  );

  return server;
});
