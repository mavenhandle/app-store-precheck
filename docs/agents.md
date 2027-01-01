# Using the pre-check from a coding agent

Everything on this page runs the free local scanner: no account, no API key, and the
scanner makes no network calls. For the optional hosted MavenHandle plugin, see
[mavenhandle-integration.md](mavenhandle-integration.md).

## As a skill

The skill tells the agent to run the scanner, then fix what it finds and run it again:

```
npx skills add mavenhandle/app-store-precheck --skill app-store-precheck
```

It works with any agent the open [`skills`](https://github.com/vercel-labs/skills) CLI
supports. The skill is `plugins/mavenhandle/skills/app-store-precheck/` in this repo:
`SKILL.md` plus the one script.

## As a local MCP server

`--mcp` starts a stdio MCP server with two read-only tools. `precheck_app`
(`{ "path": "<absolute folder>" }`) returns the same findings as `--json`.
`list_checks` (optional `{ "platform": "ios" | "android" }`) lists every check with its
platform, usual severity and the guideline it is based on, the same list as `--list-checks`.

From npm, no download step:

```
npx -y @mavenhandle/app-store-precheck --mcp
```

Or from a downloaded copy of the script: `node /absolute/path/to/precheck.mjs --mcp`.

Claude Code:

```
claude mcp add precheck -- npx -y @mavenhandle/app-store-precheck --mcp
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.precheck]
command = "npx"
args = ["-y", "@mavenhandle/app-store-precheck", "--mcp"]
```

Cursor, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "precheck": { "command": "npx", "args": ["-y", "@mavenhandle/app-store-precheck", "--mcp"] } } }
```

To run a local copy instead, use `node` as the command and
`["/absolute/path/to/precheck.mjs", "--mcp"]` as the arguments.

The npm package may lag this repository by a release; `npx github:mavenhandle/app-store-precheck`
always runs the latest commit on `main`.
