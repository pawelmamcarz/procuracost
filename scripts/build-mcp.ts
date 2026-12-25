import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { BUNDLE_PATH, NOTICES_PATH, buildMcpBundle } from "./mcp-bundle";

async function main() {
  const { code, notices } = await buildMcpBundle();
  mkdirSync(dirname(BUNDLE_PATH), { recursive: true });
  writeFileSync(BUNDLE_PATH, code);
  writeFileSync(NOTICES_PATH, notices);
}

void main();
