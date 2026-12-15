# Mimir Agent — Agensi.io skill

**Mimir** is a local-first, MCP-native multi-agent system: specialized AI agents collaborate, execute tasks in parallel, learn from every outcome, and collectively become more effective over time. Zero configuration required — it uses your editor's LLM via the MCP `sampling/createMessage` protocol (no API keys, no `.env`).

## What it gives you

| MCP tool | What it does |
|---|---|
| `mimir_run_task` | Run a task through the full agent pipeline (plan → execute → validate → review → learn) |
| `mimir_get_advice` | Get the best strategy from past similar experiences (SQLite memory) |
| `mimir_list_agents` | List available agent types and their tools |
| `mimir_get_stats` | View learning statistics and success rates |
| `mimir_submit_task` | Record a task outcome so the system learns from it |
| `mimir_spawn_agents` | Dynamically spawn agent instances for parallel work |

Agent types: **Planner** (task decomposition), **Executor** (shell commands), **Investigator** (web search / URL fetch), **Validator** (error/warning checks), **Critic** (quality scoring).

## Install

Mimir is published on npm as [`mimir-mcp-agent`](https://www.npmjs.com/package/mimir-mcp-agent). Run it with `npx` (zero install) or point your editor at a local build.

### Claude Code

File: `~/.claude/settings.json`
```json
{
  "mcpServers": {
    "mimir": {
      "command": "npx",
      "args": ["mimir-mcp-agent"]
    }
  }
}
```

### Cursor

File: `~/.cursor/mcp.json`
```json
{
  "mcpServers": {
    "mimir": {
      "command": "npx",
      "args": ["mimir-mcp-agent"]
    }
  }
}
```

### Windsurf

File: `~/.codeium/windsurf/mcp_config.json` (Windows: `%USERPROFILE%\.codeium\windsurf\mcp_config.json`)
```json
{
  "mcpServers": {
    "mimir": {
      "command": "npx",
      "args": ["mimir-mcp-agent"],
      "env": {
        "MIMIR_DB_PATH": "%USERPROFILE%\\.mimir\\memory.db"
      }
    }
  }
}
```

### VS Code

File: `%APPDATA%\Code\User\mcp.json` (or Command Palette → MCP: Configure MCP Servers)
```json
{
  "servers": {
    "mimir": {
      "command": "npx",
      "args": ["mimir-mcp-agent"]
    }
  }
}
```

## Smoke test

Paste this into your editor's chat to verify Mimir works:

> Test that Mimir is working correctly. Run these steps in order:
> 1. Use `mimir_list_agents` to show available agents
> 2. Use `mimir_get_stats` to show learning statistics
> 3. Use `mimir_run_task` to run `echo "hello from Mimir agents"`
> 4. Use `mimir_get_advice` with description `"run a shell command"`
> 5. Use `mimir_submit_task` to record `"test completed successfully"` with context `{"test": "smoke", "result": "ok"}`
> Show the result of each step.

## Learn more

- GitHub: https://github.com/Cairolj/mimir-agent
- npm: https://www.npmjs.com/package/mimir-mcp-agent
- Issues: https://github.com/Cairolj/mimir-agent/issues
- Agensi listing steps: https://www.agensi.io/sell

License: MIT · Author: cairolj
