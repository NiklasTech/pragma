# Pragma's direction and the way to 1.0

This document is where Pragma is going and what 1.0 means. It comes from the decisions on [#938](https://github.com/NiklasTech/pragma/issues/938) and its tickets #939 to #949 (December 2026). Each stage below goes through a spec and tickets before it is built.

## Positioning

> Pragma runs your coding CLIs side by side, each in its own worktree on the accounts you already have, and takes every change from task to merged PR, with a full IDE one tab away.

Pragma is a **harness around coding CLIs**: it starts them, supplies them with accounts, tools, context and worktrees, watches and steers them. It is not a second agent and not a VS Code replacement.

**Target user:** developers who already pay for one or more coding CLIs and run several agents in parallel. The maintainer is the first and strictest user.

**What Pragma does better than the alternatives:**

1. **Every CLI, every account.** Ten coding CLIs raw in a terminal, several accounts of the same CLI at once, and a handoff at the usage limit to another account or another CLI.
2. **One path from task to merge.** Issue, agent, review, PR and follow-up in one app, with a full IDE next to it.
3. **Native and open.** Tauri and Rust, small and fast, macOS, Windows and Linux on equal terms, open source, no Pragma account.

Best-of-N across vendors and runtime isolation per worktree (own ports and database per agent) are 1.x candidates, not 1.0 claims.

**Ambition:** open source with a community. No money before 1.0; whether money plays a role after 1.0 is decided then.

## The core loop

Every piece of agent work takes this path. It ends when the change is on `main`.

| #   | Step                       | At 1.0                                                                                                                                                                                                                                                          |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Hand out a task**        | One **New task** dialog (Cmd+N): prompt, CLI, account, worktree or checkout, count, terminal or chat. Every other way to start (Task board, issue, layout preset, a child spawned over MCP) leads into it. The Task board is the backlog in front of this step. |
| 2   | **Watch and answer**       | Agent panes with status (working, needs you, done), peek, Activity and notifications. Answering and steering happen here.                                                                                                                                       |
| 3   | **Review, and send back**  | Pragma's own review view: diff against the base, comments on lines that go back to the agent, take or drop single hunks.                                                                                                                                        |
| 4   | **Take the change**        | Push and open a PR (default with a GitHub remote) or merge locally. Afterwards Pragma offers to remove the worktree.                                                                                                                                            |
| 5   | **Follow up until merged** | CI failures, PR review comments and conflicts with a moved `main` go back to the agent, with a rebase offered for conflicts.                                                                                                                                    |

**Rules of the loop:**

- One task is one agent in its own worktree. Working in the checkout is a deliberate choice.
- An issue carries through the whole loop: branch name from the issue, issue text as the prompt, "Closes #n" in the PR, the issue closed after the merge.
- Nothing in the core loop needs an API key. Every AI step in it runs on the user's coding CLI accounts.

## Surfaces

- The **terminal pane** is the main surface for an agent. The **Pragma chat** over ACP is a second view for places a terminal does not fit (the phone, overviews, users without a terminal habit).
- New task starts a terminal pane by default; Pragma remembers the last choice.
- Before 1.0 the chat gets the agent's own commands and skills in its "/" menu and continuing after a restart (`session/load`). The rest of ACP (modes, `terminal/*`, auth methods, editing plans) comes with the phone.

## Coding CLIs

Two tiers:

- **First-class:** several accounts at once, resume after a restart, attention signals, Pragma's MCP server in the pane, handoff with usage-limit detection, end-to-end tests on all three platforms.
- **Runs in a terminal:** detected, starts in a pane, install hint. Nothing else is promised.

**First-class at 1.0: Claude Code and Codex.** Copilot is the next candidate; Gemini follows once it allows an MCP server per run. A CLI moves up when every first-class feature and its end-to-end tests are green on all three platforms. Anyone can deliver that in a pull request.

## Pragma's own AI

| Part                                        | At 1.0                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Commit message, PR text                     | Through a CLI's one-shot mode (`claude -p`, `codex exec`, ...) when no API key is set            |
| Edit with AI                                | Stays; through a CLI's one-shot mode by default, an API key makes it faster                      |
| Pragma's own agent loop                     | The path without a CLI subscription (API key or local model). Experimental, fixes only until 1.0 |
| Ghost text, next-edit, terminal suggestions | API key or local model only, off by default, experimental                                        |
| A coordinator model                         | None. A CLI agent using Pragma's MCP tools coordinates other agents                              |

## IDE scope

1.0 contains what is built today, made dependable. No new IDE area before 1.0 except the database viewer (decided on 2026-12-18, #1008), and every 1.0 area works on all three platforms.

| In 1.0 at today's depth                                                                                                                                                                                                         | In 1.x                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Editor with language servers, Git (changes, history, branches, PR), Processes, Debug (JS/TS, Python), Docker, databases (SQLite, PostgreSQL, MySQL), preview (HTML, Markdown, browser pane), and the MCP tools for each of them | Extensions and a gallery (#885; today's support is experimental), the Docker, Processes and Debug follow-ups #966 to #975 |

## Remote and phone

Decided now, built in 1.x. See [ADR 0001](adr/0001-pragma-service-and-clients.md).

- A **Pragma service** owns everything that runs and decides; the desktop app, a remote machine and the phone are **clients** of one versioned protocol.
- Remote machines: a version-matched `pragma-server` installed and reached over SSH.
- Phone: a Tauri mobile app that pairs by QR code and talks to the service through an end-to-end encrypted, open-source, self-hostable relay, which also sends push notifications. It covers the whole core loop without code editing and shows every agent, terminal ones included. Whether the project runs a public relay is decided in 1.x.
- Before 1.0 only the split happens: state and decisions move out of the webview into the service, and the desktop app talks to it only through the protocol.

## The stability promise

From 1.0 on, until 2.0:

| What                                                  | Promise                                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.pragma/` files (`run.json` and other project files) | **Stable.** Every file carries a schema version. Pragma reads every 1.x version; new fields are optional; nothing is removed or changes meaning. |
| Pragma's MCP tools (names, parameters, results)       | **Stable.** Tools and parameters are only added; removing or renaming one waits for 2.0.                                                         |
| The `pragma` shell command                            | **Stable** for its existing arguments.                                                                                                           |
| Workspace and session storage, app settings           | **Not a public format, but migrated.** Every update reads the previous data without losing work; downgrades are not supported.                   |
| The service protocol                                  | **Internal at 1.0.** It becomes versioned with compatibility rules when the remote server or the phone ships in 1.x.                             |
| Extension API and manifest                            | **Experimental.** May change in any release until the extension epic (#885) declares it stable.                                                  |
| Pragma's own agent loop and the key-only AI helpers   | **Experimental.**                                                                                                                                |

## 1.0 criteria

1.0 ships when all four hold, with no date:

1. The maintainer works only in Pragma for two weeks in a row on macOS, on Windows and on Linux, without leaving it for any step of the core loop.
2. No known bug loses work (worktree, transcript, unsaved changes).
3. After a restart or crash every agent and pane comes back and can continue. This holds for first-class CLIs and chat sessions; other CLIs come back as an ended pane with a restart button.
4. Every step of the core loop has an automated end-to-end test that runs in CI on all three platforms.

Quality bar besides the criteria: startup time, binary size and idle CPU with eight agents stay within 20 % of the 0.8 measurements (511 ms, 27.2 MB, 13.6 %), checked on every release.

## Stages from 0.9 to 1.0

Each stage is one minor release. The order puts the safety net first, so everything after it is built under test, and the large service split after the loop is finished, so it moves finished behavior instead of moving targets.

| Stage                            | Content                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0.9 Safety net**               | End-to-end harness: a mock model, Claude Code and Codex running against it, and the dev bridge driving the app, in CI on macOS, Windows and Linux. A test for each core loop step as it works today. Experimental labels on the own agent loop, the key-only helpers and extensions.                       |
| **0.10 Core loop complete**      | The New task dialog as the one way to start (Task board as backlog, presets, issues and MCP spawn lead into it). The issue carried through branch, prompt and PR. Follow-up: PR review comments and the rebase offer on conflicts. Commit message, PR text and Edit with AI through a CLI's one-shot mode. |
| **0.11 First-class and restore** | Codex reaches first-class (resume after a restart, usage-limit detection for the handoff). Every agent and pane comes back after a restart or crash. The chat's "/" commands and skills and `session/load`.                                                                                                |
| **0.12 Service split**           | The Pragma service and its protocol inside the desktop app (ADR 0001). Approvals, prompt delivery, handoff and session state move out of the webview; the desktop app talks only through the protocol.                                                                                                     |
| **0.13 Stable formats**          | Schema versions and migrations for `.pragma/` files and storage, versioned MCP tools, the stability promise documented, a release check list for all three platforms with the performance budget.                                                                                                          |
| **1.0**                          | Release candidates until the four criteria hold, fixes only.                                                                                                                                                                                                                                               |

**After 1.0 (1.x):** `pragma-server` over SSH, the relay and the phone app, Copilot first-class, the IDE follow-ups, extensions and a gallery, best-of-N, runtime isolation per worktree.

## Still open

- Community: contributor onboarding, how outside ideas reach the roadmap.
- Who runs a public relay, and what it costs (1.x).
- Money after 1.0.
- The bottom command line needs a new concept (a separate design question).
