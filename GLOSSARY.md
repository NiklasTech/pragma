# Pragma

Pragma is a desktop app that runs coding agents side by side and lets a developer hand out tasks, watch the agents and review their changes, with a full IDE one tab away.

## Language

**Coding CLI**:
A third-party command-line coding agent that Pragma runs, such as Claude Code, Codex or Gemini CLI.
_Avoid_: Provider, model, bot

**Agent**:
One running instance of a coding CLI (or of Pragma's chat) working on one task, usually in its own worktree.
_Avoid_: Session (when the running instance is meant), bot, assistant

**Harness**:
Pragma's role around the coding CLIs: it starts them, supplies them with accounts, tools, context and worktrees, watches them and steers them.
_Avoid_: Wrapper, launcher, orchestrator

**Core loop**:
The path every piece of agent work takes in Pragma, ending when the change is on `main`: hand out a task, watch and answer, review and send back, take the change, follow up until merged.
_Avoid_: Workflow, pipeline

**Task**:
One piece of work handed to one agent, usually in its own worktree; before it starts it waits on the Task board.
_Avoid_: Job, ticket (when Pragma's own unit is meant)

**First-class CLI**:
A coding CLI for which Pragma promises accounts, resume, attention signals, its MCP server and the handoff on every platform; every other coding CLI only runs in a terminal.
_Avoid_: Supported CLI, official CLI

**Pragma service**:
The part of Pragma that owns agents, worktrees and projects and that clients connect to; it can run inside the desktop app or on another machine.
_Avoid_: Backend, daemon, server (when the role is meant)

**Client**:
Anything a developer uses to reach a Pragma service, such as the desktop app or a phone.
_Avoid_: Frontend, viewer, remote

**Relay**:
A service both a Pragma service and a phone dial out to, which passes their encrypted messages and sends push notifications without being able to read them.
_Avoid_: Proxy, cloud, backend

**Stability promise**:
What Pragma keeps compatible from 1.0 until 2.0, such as its project files and MCP tools; anything marked experimental is outside it.
_Avoid_: Guarantee, API contract
