# ProcuraCost in your assistant

A skill and a local MCP server that run the model 2.3 comparison inside Claude
Code, Codex, Grok Build or any MCP client. The server is one JavaScript file
that runs on your computer. It needs Node 20 or later, makes no network calls
and needs no `npm install`.

The skill tells the assistant not to pick a winner or a procedure. That is an
instruction, not a guarantee: the tools never name one, but check what the
assistant adds in its own words.

The assistant you use still receives what you type and what the tool returns.
Do not paste figures you may not share with its provider.

## Tools

| Tool | Returns |
|---|---|
| `list_scenarios` | The ten registered scenarios, or one with its step and role identifiers |
| `compare` | Both workflow designs, the difference with its envelope, drivers and warnings |
| `decision_record` | The full Markdown record, as the web calculator exports it, in parts when long |

## Claude Code

```text
/plugin install procuracost --marketplace pawelmamcarz/procuracost
```

On versions older than 2.1.275:

```text
/plugin marketplace add pawelmamcarz/procuracost
/plugin install procuracost@procuracost
```

## Codex and Grok Build

Clone the repository, then link the skill where both hosts look for it:

```bash
git clone https://github.com/pawelmamcarz/procuracost.git ~/procuracost
```

```bash
mkdir -p ~/.agents/skills
ln -s ~/procuracost/agent/skills/procuracost ~/.agents/skills/procuracost
```

Add the server in Codex:

```bash
codex mcp add procuracost -- node ~/procuracost/agent/dist/procuracost-mcp.mjs
```

Or in Grok Build:

```bash
grok mcp add procuracost -- node ~/procuracost/agent/dist/procuracost-mcp.mjs
```

Update with `git -C ~/procuracost pull`.

In Codex with a custom or local model, long records can be cut. Add this line at
the top of `~/.codex/config.toml`:

```toml
tool_output_token_limit = 12000
```

## Other MCP clients

```json
{
  "mcpServers": {
    "procuracost": {
      "command": "node",
      "args": ["/absolute/path/to/procuracost/agent/dist/procuracost-mcp.mjs"]
    }
  }
}
```

## Ask it

> Compare the two workflows for a discovery and co-design purchase. A day of
> delay costs us 2,000 to 6,000 PLN, most likely 4,000.

## Limits

- Every run starts from one of the ten registered scenarios. Sectoral and
  defence procurement are not covered.
- Only one scenario is under PZP: a public IT open procedure with preliminary
  market consultation. The others follow a private purchasing policy.
- You can change the contract value, daily cost of delay, role hourly rates,
  the competition stress and unlocked steps. You cannot add or remove steps,
  change the initiation date or set amendment costs. Use the
  [web calculator](https://www.procuracost.com/calculator) to edit process maps.
- The contract value affects the difference only with a declared competition
  stress. You choose the side; the stress rates themselves are fixed.
- Day figures in the model are calendar days.
- The output is a cost comparison, not legal advice or a choice of procedure.

## Developing

Sources are in `agent/src/`. The committed file in `agent/dist/` is generated:

```bash
npm run build:mcp
```

A test fails when it is stale, including after changes under `lib/`.
