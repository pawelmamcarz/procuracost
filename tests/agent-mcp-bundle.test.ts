import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { afterAll, describe, expect, it } from "vitest";

import { BUNDLE_PATH, NOTICES_PATH, buildMcpBundle } from "../scripts/mcp-bundle";

interface Reply {
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ text: string }>;
    tools?: Array<{ name: string }>;
    serverInfo?: { name: string };
  };
}

async function talk(requests: Array<[string, unknown]>): Promise<Reply[]> {
  const directory = mkdtempSync(join(tmpdir(), "procuracost-mcp-"));
  directories.push(directory);
  const server = join(directory, "server.mjs");
  copyFileSync(BUNDLE_PATH, server);
  const child = spawn(process.execPath, [server], {
    cwd: directory,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const next = async () => {
    const line = await lines.next();
    if (line.done) throw new Error("server closed stdout");
    return JSON.parse(line.value) as Reply;
  };

  try {
    send({
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
      },
    });
    const replies = [await next()];
    send({ method: "notifications/initialized" });
    for (const [index, [method, params]] of requests.entries()) {
      send({ id: index + 1, method, params });
      replies.push(await next());
    }
    return replies;
  } finally {
    child.kill();
  }
}

const directories: string[] = [];
const call = (name: string, args: object): [string, unknown] => [
  "tools/call",
  { name, arguments: args },
];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

describe("agent MCP bundle", () => {
  it("is committed up to date (run npm run build:mcp)", async () => {
    const built = await buildMcpBundle();
    expect(readFileSync(BUNDLE_PATH, "utf8") === built.code).toBe(true);
    expect(readFileSync(NOTICES_PATH, "utf8")).toBe(built.notices);
  });

  it("serves the three tools with no node_modules", async () => {
    const [hello, list, compared] = await talk([
      ["tools/list", {}],
      call("compare", { scenarioId: "discovery_solution_codesign" }),
    ]);
    expect(hello.result?.serverInfo?.name).toBe("procuracost");
    expect(list.result?.tools?.map(({ name }) => name).sort()).toEqual([
      "compare",
      "decision_record",
      "list_scenarios",
    ]);
    const body = JSON.parse(compared.result!.content![0].text);
    expect(body.difference.operation).toBe("formalSequential_minus_adaptiveCompliant");
  });

  it("sends record warnings beside the unchanged Markdown", async () => {
    const [, record] = await talk([
      call("decision_record", {
        scenarioId: "discovery_solution_codesign",
        lang: "en",
        contractValue: 400000,
      }),
    ]);
    expect(record.result?.content).toHaveLength(2);
    expect(record.result?.content?.[0].text.startsWith("# ")).toBe(true);
    expect(record.result?.content?.[1].text).toContain("did not affect the difference");
    expect(record.result?.content?.[1].text).toMatch(/Part 1 of \d/);
  });

  it("returns errors to the assistant instead of ignoring input", async () => {
    const [, unknown, typo] = await talk([
      call("compare", { scenarioId: "nope" }),
      call("compare", { scenarioId: "discovery_solution_codesign", contractvalue: 1 }),
    ]);
    expect(unknown.result?.isError).toBe(true);
    expect(unknown.result?.content?.[0].text).toContain("discovery_solution_codesign");
    expect(typo.result?.isError).toBe(true);
    expect(typo.result?.content?.[0].text).toContain("contractvalue");
  });
});
