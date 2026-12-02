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
The path every piece of agent work takes in Pragma: hand out a task, watch the agent, review its change, take the change.
_Avoid_: Workflow, pipeline

**Pragma service**:
The part of Pragma that owns agents, worktrees and projects and that clients connect to; it can run inside the desktop app or on another machine.
_Avoid_: Backend, daemon, server (when the role is meant)

**Client**:
Anything a developer uses to reach a Pragma service, such as the desktop app or a phone.
_Avoid_: Frontend, viewer, remote
