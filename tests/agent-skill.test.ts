import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { listScenariosSchema, runSchema } from "../agent/src/tools";

const read = (path: string) => readFileSync(path, "utf8");
const skill = read("agent/skills/procuracost/SKILL.md");
const TOOLS = ["list_scenarios", "compare", "decision_record"];

describe("agent skill and plugin", () => {
  it("has the frontmatter every host requires", () => {
    const frontmatter = skill.split("---")[1];
    expect(frontmatter).toMatch(/^name: procuracost$/m);
    expect(frontmatter).toMatch(/^description: .{40,1000}$/m);
  });

  it("names only tools that the server registers", () => {
    const server = read("agent/src/server.ts");
    for (const tool of TOOLS) {
      expect(skill).toContain(`\`${tool}\``);
      expect(server).toContain(`"${tool}"`);
    }
  });

  it("covers every input the user can set", () => {
    const fields = Object.keys(runSchema.shape).filter((field) => field !== "scenarioId");
    for (const field of fields) expect(skill).toContain(`\`${field}\``);
    expect(Object.keys(listScenariosSchema.shape)).toContain("scenarioId");
  });

  it("keeps the rules that headless runs showed were needed", () => {
    const flat = skill.replace(/\s+/g, " ");
    expect(flat).toContain("demands one answer");
    expect(flat).toContain("without calling `compare`");
    expect(flat).toContain("calendar day");
    expect(flat).toContain("every part");
  });

  it("imports the model only through its curated barrel", () => {
    for (const source of ["agent/src/tools.ts", "agent/src/server.ts"]) {
      const imports = [...read(source).matchAll(/from "([^"]*model-v2[^"]*)"/g)].map(
        ([, specifier]) => specifier
      );
      expect(imports).toEqual(["@/lib/model-v2"]);
    }
  });

  it("points its manifests at files that exist", () => {
    const marketplace = JSON.parse(read(".claude-plugin/marketplace.json"));
    expect(marketplace.plugins[0].source).toBe("./agent");
    const mcp = JSON.parse(read("agent/.mcp.json"));
    const bundle = mcp.mcpServers.procuracost.args[0].replace("${CLAUDE_PLUGIN_ROOT}", "agent");
    expect(existsSync(bundle)).toBe(true);
    expect(existsSync("agent/.claude-plugin/plugin.json")).toBe(true);
  });
});
