# The MavenHandle plugin (optional, hosted)

This page is about an optional hosted service. The scanner in this repository does not need
it: the scanner is MIT-licensed, runs locally and needs no account.

The MavenHandle plugin connects Claude Code or OpenAI Codex to MavenHandle's servers. It
needs a free MavenHandle account; you can create one when you first connect. Unlike the
local scanner, its scans run on MavenHandle's servers and read the source you connect on
mavenhandle.com (GitHub or a zip upload), not your local folder.

What the agent can do with it: list your apps, add one, start a scan (it uses your
account's monthly scans) and read the results with the next step. Every blocker and
critical finding comes with what is wrong, why, and what to change where, so the agent can
fix it in your code. If you tick store access when you connect, it can also build an app
whose store delivery is set up and upload it to Google Play internal testing or TestFlight.
It cannot pay, download builds or fixed code, or send a build for review or to production.
Those steps are done on mavenhandle.com. Disconnect any time under Account → Connected
coding agents.

## Claude Code

```
/plugin marketplace add mavenhandle/app-store-precheck
/plugin install mavenhandle@mavenhandle
```

The plugin includes both skills (the local pre-check and the hosted one). Or add only the
hosted server: `claude mcp add --transport http mavenhandle https://mavenhandle.com/api/agent/v1/mcp`,
then run `/mcp` to sign in.

## Codex

```
codex plugin marketplace add mavenhandle/app-store-precheck
```

then open `/plugins` in Codex and install MavenHandle. Or add only the server to
`~/.codex/config.toml`:

```toml
[mcp_servers.mavenhandle]
url = "https://mavenhandle.com/api/agent/v1/mcp"
```

and run `codex mcp login mavenhandle`.

## Other agents

Install only the hosted skill with the open `skills` CLI:

```
npx skills add mavenhandle/app-store-precheck --skill mavenhandle-launch
```

That skill needs the MCP server too. Add `https://mavenhandle.com/api/agent/v1/mcp` as a
remote (streamable HTTP) MCP server in your agent, and sign in when it asks.

## What is in this repository

- `plugins/mavenhandle/skills/app-store-precheck/`: the local pre-check (one Node script
  that reads files and makes no network calls), its `SKILL.md` and tests.
- `plugins/mavenhandle/skills/mavenhandle-launch/SKILL.md`: text only; its scans run on
  MavenHandle's servers.
- `plugins/mavenhandle/.mcp.json`: the address of the hosted MCP server.
- `action.yml` (GitHub Action), `package.json` (npm) and `server.json` (MCP registry entry)
  at the root package the local script.
