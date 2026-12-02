# Competitors and where Pragma differs

Research for issue #939 (wayfinder map #938). Checked on 2026-12-02 against official sites, docs and repositories. Numbers in brackets point to the sources at the end. Prices are list prices in USD per month and change often.

## Question

Who already offers "several coding agents in parallel, watched and reviewed", and where is the gap Pragma can own?

## Short answer

The core loop of Pragma (one worktree per agent, a status list, a diff review that sends comments back to the agent, then commit and pull request) is now standard. At least eight products ship it, and several open source ones are larger than Pragma: Orca has about 151k GitHub stars, Paradev (formerly Superset) about 17k [33, 21]. Phone access, SSH or cloud workspaces and Slack, Linear or GitHub triggers have also become common features of the dedicated tools.

What no product does well yet:

1. **A full IDE next to many raw CLIs.** Orca calls itself "editor-first, not IDE-first" and sends type checkers and linters to a terminal pane [35]. Paradev, Conductor and Nimbalyst ship a file editor or open the workspace in Cursor or another IDE [22, 6]. Their language support goes as far as a file editor, and none of them documents language servers or a debugger. VS Code and Zed are full IDEs, but VS Code only runs its Copilot, Claude and Codex harnesses [15], and Zed's worktree threads have no pull request flow [18].
2. **Several accounts of one CLI used at the same time.** Orca can switch accounts and shows usage limits [33]; Conductor shows spend [4]. None documents giving one batch of tasks to two Claude Code accounts at once.
3. **Best-of-N across vendors, with a comparison.** Grok Build's `/best-of-n` runs one task on several models, but only inside its own harness, and it "only compares results" [11]. Elsewhere you compare worktrees by hand.
4. **Runtime isolation per worktree on the local machine.** Every vendor warns that worktrees do not isolate processes, ports or security [3, 21, 14]. Only cloud VMs, Orca's container recipes and the Copilot app's local sandbox go further [34, 16]. Grok Build's cleanup can even delete uncommitted work [11].

Pragma also lacks features its competitors now have: phone access, remote (SSH or cloud) workspaces, issue tracker and chat triggers, scheduled runs and watching pull request checks.

## Market changes in 2026

These changes shape the field more than any feature:

- **Conductor** was acquired by Meta on 2026-11-04. Cloud workspaces were wound down, and updates were announced only until early 2027 [5, 36]. A later changelog entry, "Conductor is back" (2026-11-13), says it "isn't shutting down", and releases continue, including Meta's Muse Code harness on 2026-12-01 [4]. Paradev's FAQ says Conductor is closed to new users [22].
- **Cursor is now Grok Build.** cursor.com shows "Cursor is now Grok Build", and Cursor's docs redirect to docs.grok.com [8, 9]. SpaceX signed an all-stock deal for Anysphere valued at $60bn [37]. Plans are now billed through the X subscription [12].
- **Superset is now Paradev.** superset.sh redirects to paradev.com, and the CLI is still called `superset` [21, 22].
- **Crystal is deprecated** in favor of Nimbalyst (February 2026) [6].
- **Vibe Kanban is sunsetting** [27].
- **OpenAI's Codex app is now part of the ChatGPT desktop app**: the Codex app docs redirect to the ChatGPT desktop docs [28].
- **Warp's client became open source** (AGPL-3.0) in April 2026 [20].

## Comparison table

Kinds of product: _IDE_ is an editor with agents, _Orchestrator_ is a desktop app built around parallel agents, _Terminal_ is a terminal or TUI, _Vendor app_ is a first-party app for one vendor's agent.

| Product                                  | Kind                               | CLIs or models                                                                                                                                          | Worktrees                                                                    | Review flow                                                                                                          | Remote or phone                                                                                                | Platforms                                                   | License                                                   | Pricing                                                                                 |
| ---------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Pragma**                               | IDE + orchestrator                 | 10 CLIs over ACP (Claude Code, Codex, Gemini, Copilot, Cursor, OpenCode, Kimi, Grok Build, Hermes, DeepSeek); several accounts per CLI                  | One per agent, automatic                                                     | Review sheet: keep or undo, comments back to the agent, commit and PR                                                | None                                                                                                           | macOS, Windows, Linux                                       | Apache-2.0                                                | Free                                                                                    |
| **Conductor**                            | Orchestrator (chat UI)             | Bundled Claude Code, Codex, OpenCode; Cursor via API key; Muse Code [2, 4]                                                                              | One per workspace, automatic [3]                                             | Diff viewer with line comments sent to the agent, Checks tab (CI, deployments, comments, todos), PR [1]              | iOS app with E2E remote control (experimental); cloud workspaces [1, 4]                                        | macOS only [1]                                              | Proprietary                                               | App free; Pro, Team, Enterprise for cloud, price not published on the official site [1] |
| **Claude Squad**                         | Terminal (TUI on tmux)             | Claude Code, Codex, Gemini, Aider, any CLI via `-p` [7]                                                                                                 | One per session, automatic [7]                                               | Diff tab; `c` commits and pauses, `s` commits and pushes [7]                                                         | None                                                                                                           | macOS, Linux (needs tmux); Windows not documented           | AGPL-3.0                                                  | Free                                                                                    |
| **Crystal / Nimbalyst**                  | Orchestrator + visual editors      | Claude Code, Codex; OpenCode, Copilot alpha; Gemini via extension [6, 30]                                                                               | Optional, one click [30]                                                     | Every edit shown as a diff to approve; AI commits [30]                                                               | iOS companion app [30]                                                                                         | macOS, Windows, Linux [30]                                  | MIT                                                       | Free for individuals; Teams free in beta [30]                                           |
| **Grok Build (formerly Cursor)**         | IDE + Agents Window + cloud agents | Own harness; models from Anthropic, Google, SpaceXAI, Meta, DeepSeek, Z.ai, Moonshot [12]                                                               | Automatic; cap of 25, cleanup can delete uncommitted work; `/best-of-n` [11] | Diffs view, commit and PR in app; cloud agents return PRs with screenshots and videos [10]                           | iOS app, web, Slack, Linear, GitHub, Teams, Jira; cloud VMs [9]                                                | macOS, Windows, Linux [38]                                  | Proprietary                                               | Free, Plus $8, Premium $30, Super $100, Ultra $200; cloud agents from Premium [12, 13]  |
| **VS Code Agents window**                | IDE                                | Harnesses: Copilot, Claude (Agent SDK), Codex; "Local" harness deprecated [15]                                                                          | "New Worktree" option per session [14]                                       | Changes view (branch, session, last turn), line feedback, commit, PR, experimental agent merge [14]                  | SSH, Dev Tunnels, cloud sessions; GitHub Mobile for GitHub environments [14, 17]                               | macOS, Windows, Linux, web [17]                             | MIT (Code-OSS); Microsoft build under the product license | Copilot Free, Pro $10, Pro+ $39, Max $100 [19]                                          |
| **GitHub Copilot app**                   | Vendor app                         | Copilot CLI and SDK, several models, BYOK [16]                                                                                                          | One per session, automatic [16]                                              | Review, PR, CI results, merge from the app; Agent Merge [16, 39]                                                     | Cloud sandboxes followed from GitHub Mobile [16]                                                               | macOS, Windows, Linux [16]                                  | Proprietary                                               | All Copilot plans [16]                                                                  |
| **Zed**                                  | IDE                                | Own agent; ACP agents (Claude, Codex, OpenCode, Copilot, Cursor, Gemini, others); Terminal Threads for any CLI [23, 25]                                 | Optional per thread, detached HEAD [18]                                      | Review the diff, then "merge through your normal Git workflow"; Terminal Threads have no review integration [18, 25] | SSH remote projects                                                                                            | macOS, Windows, Linux [26]                                  | GPL-3.0 editor, Apache-2.0 parts                          | Personal $0 (external agents unlimited), Pro $10, Business $30 [24]                     |
| **Warp**                                 | Terminal + cloud agents            | Own agent; 16 CLIs detected (Claude Code, Codex, Gemini, Copilot, Cursor, Grok Build, Kiro and more); Claude Code and Codex as cloud harnesses [31, 32] | Guide recommends one per agent; Warp detects them [32]                       | Code review panel with inline comments for every supported CLI [31]                                                  | Web, mobile, IDE for cloud runs ("Factories") [20]                                                             | macOS, Windows, Linux [40]                                  | AGPL-3.0 client; Oz cloud proprietary [20]                | Free, Build $20, Max $200, Business $50 per user [41]                                   |
| **Paradev (formerly Superset)**          | Orchestrator (terminal or chat)    | Any CLI; built-in Claude Code, Codex, OpenCode, Cursor Agent, Gemini, Amp, Copilot and 15+ more [22]                                                    | One per task, automatic [21]                                                 | Diff viewer with comments, line selections to an agent, PR checks and merge [22]                                     | iOS and Android, web, relay to own machines (Pro); cloud workspaces (Team) [21]                                | macOS, Linux; no Windows [22]                               | MIT                                                       | Free; Pro $20, Team $60, Ultra $200 per user [42]                                       |
| **Orca**                                 | Orchestrator + editor              | Any CLI, raw terminal or chat UI [33]                                                                                                                   | One per task, automatic [33]                                                 | Line notes back to the agent, commit and PR drafts, failing checks sent to the agent [33]                            | iOS, Android, remote Orca server, SSH, cloud VM or Docker per worktree, Slack, Linear and GitHub bots [33, 34] | macOS, Windows, Linux [33]                                  | MIT                                                       | Free; you pay your own VMs [34]                                                         |
| **Emdash**                               | Orchestrator                       | Auto-detects Claude Code, Codex, Cursor, OpenCode, Amp, Devin, Qwen Code, Droid, Copilot [29]                                                           | One per agent, automatic [29]                                                | Diffs, PR, CI checks, merge; tickets from Linear, GitHub, Jira and others [29]                                       | SSH remote projects; no phone [29]                                                                             | macOS, Windows, Linux [29]                                  | Apache-2.0                                                | Free (Classic)                                                                          |
| **Paseo**                                | Orchestrator (daemon + clients)    | Claude Code, Codex, OpenCode, Pi, Cursor, Antigravity, Muse Code; others via ACP [43]                                                                   | Optional [43]                                                                | Changed files, diffs, commits, "Ready to review" group [43]                                                          | iOS, Android, web; E2E relay or own tunnel [43]                                                                | Desktop and mobile; Windows and Linux not named on the site | Apache-2.0 [43]                                           | Free; Paseo Hub paid [43]                                                               |
| **Claude Code desktop**                  | Vendor app                         | Claude Code only [44]                                                                                                                                   | Optional, off by default, `.claude/worktrees/` [44]                          | Diff with line comments, `/code-review`, PR with CI status, auto-fix, merge when ready [44]                          | Cloud sessions, SSH, Remote Control, Claude mobile app [44]                                                    | macOS, Windows, Linux beta [44]                             | Proprietary                                               | Claude plans [44]                                                                       |
| **ChatGPT desktop (formerly Codex app)** | Vendor app                         | Codex only [28]                                                                                                                                         | Managed worktrees, handoff between Local and Worktree [45]                   | Diff pane with inline comments, stage or revert hunks [46]                                                           | ChatGPT mobile app controls the connected computer [45]                                                        | macOS, Windows, Linux [28]                                  | Proprietary (Codex CLI is Apache-2.0)                     | Free, Go $8, Plus $20, Pro [47]                                                         |
| **Google Antigravity**                   | Vendor app + IDE + CLI             | Gemini models (no model list on the site) [48]                                                                                                          | Not documented on the site                                                   | Artifacts                                                                                                            | Web app; no phone documented                                                                                   | macOS, Windows, Linux [48]                                  | Proprietary                                               | Free for individuals [48]                                                               |
| **Vibe Kanban**                          | Kanban + orchestrator              | 10+ CLIs [27]                                                                                                                                           | Per workspace                                                                | Diffs, inline comments, PR [27]                                                                                      | Self-hosted tunnel [27]                                                                                        | npx, Docker                                                 | Apache-2.0                                                | Sunsetting [27]                                                                         |

## Notes per product

**Conductor.** A Mac app with its own chat UI on top of bundled Claude Code and Codex. Each workspace is a Git worktree on a new branch from `origin` [3]. Its review flow is the most complete: a diff viewer with line comments that become composer attachments, an agent `Review` action, and a Checks tab that tracks CI, deployments, GitHub comments and todos. It also follows a PR until merge [1]. Phone access goes through an iOS app with end-to-end encrypted remote control [1]. Its future depends on Meta; see Market changes.

**Claude Squad.** A Go TUI that starts each agent in a tmux session with its own worktree. It is small and keyboard driven, and has no IDE, phone access or PR checks. Latest release v1.0.20 on 2026-08-20; still maintained [7].

**Crystal / Nimbalyst.** Crystal (MIT, last release v0.3.5 on 2026-02-26) is replaced by Nimbalyst. Nimbalyst adds visual editors (Markdown, diagrams, mockups), tasks and an iOS app that sends a push when an agent waits [6, 30].

**Grok Build (formerly Cursor).** A full IDE with its own agent. The Agents Window runs agents locally, in cloud VMs or over SSH. A cloud agent can be moved to the local machine and back [10]. Worktree setup is configured in `.cursor/worktrees.json`. Cleanup does not check Git status, so uncommitted or unpushed work can be deleted [11]. It runs its own harness and its own billed models, not your Claude or Codex subscription.

**VS Code Agents window.** Agents run as harnesses inside VS Code: Copilot, Claude (on the Anthropic Agent SDK, billed through Copilot or your own key) and Codex (through the OpenAI extension or an experimental Agent Host) [15]. Sessions can be arranged in a grid. Worktree isolation exists only in the Agents window [14]. There is no raw TUI of other CLIs.

**GitHub Copilot app.** Announced at Microsoft Build 2026, generally available since 2026-06-17 [39]. It gives each session a worktree and branch, a "My Work" view across repos, cloud sandboxes and a local sandbox [16].

**Zed.** Parallel agents shipped in April 2026 (v0.233.5). The Threads Sidebar mixes Zed's agent, ACP agents and, since 2026-05-20, Terminal Threads for any CLI [18, 25]. Zed's own blog says ACP agents "offer tighter integration with Zed's editing and review workflows" than Terminal Threads [25]. Zed does not charge for external agents [23].

**Warp.** A terminal that detects 16 coding CLIs and adds a rich input editor, notifications (Claude Code, Codex and OpenCode only), vertical tabs with status, and code review comments [31]. Its business focus has moved to cloud "Factories": fleets of agents defined in `factory.yaml` and coordinated by a routing agent [20].

**Paradev (formerly Superset).** The closest match to Pragma's agent side: any CLI as a terminal or chat, a worktree per task, status sounds and badges, diff comments, PR checks, an in-app browser with a design mode, a file editor and "open in your IDE" [22]. It has no Windows build. Remote access, phone apps, automations, Linear and Slack need Pro [21].

**Orca.** The largest open source project in this space (about 151k stars, release v1.4.287 on 2026-12-02, daily releases). It runs any CLI in a raw terminal or a chat UI, has an orchestrator agent that starts worker agents, bots driven from Slack, Linear and GitHub, phone apps, SSH, remote servers and per-worktree cloud VMs or Docker containers [33, 34]. Its editor is Monaco with plugins, explicitly "editor-first, not IDE-first" [35]. It also shows account usage and switches accounts without logging out [33].

**Emdash.** An Apache-2.0 desktop app with nine auto-detected CLIs, SSH or SFTP remote projects with keychain-stored credentials, and tickets from many issue trackers [29]. The open source app is now called "Emdash Classic"; the new Emdash targets team and cloud infrastructure.

**Paseo.** A daemon that can run headless, with desktop, web, iOS and Android clients over an end-to-end encrypted relay or your own tunnel [43].

**Vendor apps (Claude Code desktop, ChatGPT desktop, Copilot app, Antigravity).** Each runs only its own vendor's agent, but with deep integration: Claude Code desktop has `/code-review`, PR auto-fix and merge when ready, plus phone control [44]. The ChatGPT desktop app moves a chat between Local and a worktree [45]. They compete for the same users, but they cannot run several vendors side by side.

## Gaps none of them fill well

1. **A full IDE next to many raw CLIs, in one review loop.** The orchestrators that run any CLI (Orca, Paradev, Emdash, Conductor, Nimbalyst) ship a file editor at most, and none documents language servers or a debugger [35, 22]. The IDEs that have these (VS Code, Zed, Grok Build) run their own agent, a fixed set of harnesses or ACP. In Zed the raw CLI path (Terminal Threads) has no review integration [25], and its worktree threads end in "your normal Git workflow" without a PR flow [18]. Pragma's two tabs (Agents and Code: LSP, debugger, run configurations, Git) on the same project and worktrees is the clearest difference.
2. **Several accounts of one CLI at the same time.** Orca switches accounts and shows limits [33], and Conductor shows spend [4]. No product documents giving one batch of tasks to a work and a personal account of the same CLI in parallel. Pragma's start card does this.
3. **Best-of-N across vendors, with a comparison.** Grok Build's `/best-of-n` gives each model its own worktree but stays inside one harness, and it only compares results [11]. Paradev suggests trying "two approaches" in two worktrees [22]. None offers a side-by-side comparison of the results of Claude Code, Codex and Gemini on the same task, with a way to keep the winner.
4. **Local runtime isolation per worktree.** Conductor, Paradev and VS Code all say worktrees are not a security or process boundary [3, 21, 14]. Ports, databases and dev servers still collide. Only Orca's per-worktree Docker or VM recipes, Conductor's "Spotlight testing" and the Copilot app's local sandbox address it [34, 1, 16]. A simple local answer (port and environment allocation per worktree, safe cleanup that never deletes uncommitted work) is still open.

### Where Pragma is behind

These features are common in the market and missing from Pragma's README:

- **Phone access**: Conductor, Paradev, Orca, Nimbalyst, Paseo, Claude Code, ChatGPT, Grok Build and Copilot all have it.
- **Remote workspaces**: Orca, Emdash, Grok Build, Claude Code desktop and VS Code offer SSH. Paradev, Orca, Conductor, Grok Build, Copilot and Warp offer cloud.
- **Triggers from Slack, Linear, GitHub or a schedule**: Orca, Paradev, Grok Build, Warp, ChatGPT desktop and Emdash.
- **Following a PR until merge**: checks, review comments sent back to the agent, auto-fix and merge in Conductor, Claude Code desktop, VS Code, the Copilot app, Paradev and Orca.

## Uncertain or unverified

- **Conductor's future** under Meta is unclear: wind-down announced, then "Conductor is back" [4, 36]. Paid plan prices are not on the official site. Third-party sites quote $50 for Pro; not verified.
- **Grok Build and Cursor**: the rename and the SpaceX deal are confirmed by cursor.com and press reports [8, 37]. Whether the deal has closed differs between reports.
- **Copilot Pro and third-party agents**: the Copilot plans page contradicts itself on whether Pro includes Claude and Codex [19].
- **Antigravity**: the site does not document worktrees or the review flow; not checked in deeper docs.
- **Paseo**: the site says Apache 2.0, but GitHub reports no standard license (NOASSERTION). Windows and Linux desktop builds are not named on the site.
- **Claude Squad on Windows**: needs tmux. Windows is not documented; WSL probably works but was not checked.
- **Star counts** were read from the GitHub API on 2026-12-02.

## Sources

1. Conductor docs, full text: https://www.conductor.build/llms-full.txt (FAQ, Diff Viewer, Checks, Remote Control, Cloud FAQ, Get started)
2. Conductor harnesses: https://www.conductor.build/docs/reference/harnesses
3. Conductor workspaces and branches: https://www.conductor.build/docs/concepts/workspaces-and-branches
4. Conductor changelog: https://www.conductor.build/changelog and https://www.conductor.build/changelog/0.102.0-muse-code-in-conductor and https://www.conductor.build/changelog/0.94.2-conductor-is-back
5. The Next Web, Meta buys Conductor: https://thenextweb.com/news/meta-acquires-conductor-ai-coding-agents-superintelligence-labs
6. Crystal repository: https://github.com/stravu/crystal
7. Claude Squad repository: https://github.com/smtg-ai/claude-squad
8. cursor.com home page (banner "Cursor is now Grok Build"): https://cursor.com/
9. Grok Build cloud agents: https://docs.grok.com/build/agents-window/cloud-agent
10. Grok Build Agents Window: https://docs.grok.com/build/agents-window/agent/agents-window
11. Grok Build worktrees: https://docs.grok.com/build/agents-window/configuration/worktrees
12. Grok Build models and pricing: https://docs.grok.com/build/agents-window/models-and-pricing
13. X subscription pricing: https://docs.grok.com/x-subscription/pricing
14. VS Code Agents window: https://code.visualstudio.com/docs/agents/run/agents-window
15. VS Code agent harnesses: https://code.visualstudio.com/docs/agents/agent-harnesses
16. GitHub Copilot app docs: https://docs.github.com/en/copilot/concepts/agents/github-copilot-app
17. VS Code, Build with AI: https://code.visualstudio.com/docs/copilot/agents/overview
18. Zed parallel agents: https://zed.dev/docs/ai/parallel-agents
19. GitHub Copilot plans: https://github.com/features/copilot/plans
20. Warp home page and open source announcement: https://www.warp.dev/ and https://www.warp.dev/blog/warp-is-now-open-source
21. Paradev home page: https://paradev.com/
22. Paradev repository README: https://github.com/ParadevAI/Paradev
23. Zed external agents: https://zed.dev/docs/ai/external-agents
24. Zed pricing: https://zed.dev/pricing
25. Zed Terminal Threads blog post: https://zed.dev/blog/terminal-threads
26. Zed download: https://zed.dev/download
27. Vibe Kanban repository: https://github.com/BloopAI/vibe-kanban
28. ChatGPT desktop app docs (former Codex app page): https://developers.openai.com/codex/app.md
29. Emdash repository: https://github.com/generalaction/emdash
30. Nimbalyst home page and repository: https://nimbalyst.com/ and https://github.com/Nimbalyst/nimbalyst
31. Warp third-party CLI agents: https://docs.warp.dev/agent-platform/cli-agents/overview/
32. Warp, run multiple AI coding agents: https://docs.warp.dev/guides/agent-workflows/how-to-run-multiple-ai-coding-agents/
33. Orca repository README: https://github.com/stablyai/orca
34. Orca ways to run: https://orca.dev/docs/ways-to-run
35. Orca Monaco editor: https://orca.dev/docs/editing/monaco
36. The Register on Conductor and Meta: https://theregister.com/ai-and-ml/2026/11/05/meta-brings-conductor-on-board-its-model-train/5307711
37. The Next Web, SpaceX Cursor acquisition: https://thenextweb.com/news/spacex-cursor-acquisition-official-60-billion
38. Cursor downloads: https://cursor.com/downloads
39. GitHub changelog, Copilot app generally available: https://github.blog/changelog/2026-06-17-github-copilot-app-generally-available
40. Warp download: https://www.warp.dev/download
41. Warp pricing: https://www.warp.dev/pricing
42. Paradev pricing: https://paradev.com/pricing
43. Paseo home page: https://paseo.sh/
44. Claude Code desktop docs: https://code.claude.com/docs/en/desktop
45. ChatGPT desktop worktrees: https://developers.openai.com/codex/app/worktrees.md
46. Codex app features and diff pane: https://developers.openai.com/codex/app/features
47. Codex pricing: https://developers.openai.com/codex/pricing.md
48. Google Antigravity: https://antigravity.google/
