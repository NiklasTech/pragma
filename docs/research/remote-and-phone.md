# Prior art for remote and phone access

Research for issue #940 (wayfinder map #938). Question: how do existing tools let you reach a coding environment or agent from another machine or a phone, and what architecture do they use? Sources were read on 2026-12-02. Every claim links to the document or source file that owns it; the "Sources" section at the end lists them all.

Pragma's goal after 1.0: a Pragma service runs anywhere (laptop, workstation, VM), and the desktop app and a phone are both clients of it. Phone use means watching agents, answering their questions, giving tasks and reviewing diffs. Remote-machine use means opening a project over SSH or connecting to a Pragma that runs elsewhere.

## Summary

The tools fall into three architectures:

1. **Split UI and headless server over SSH** (VS Code Remote-SSH, Zed). The desktop client starts a headless server of the exact same version on the remote host and speaks an RPC protocol over the SSH connection. Auth is plain SSH. There is no relay. This works well for "open a project on another machine". It does not help a phone.
2. **Self-hosted service plus a browser client on a private network** (code-server, openvscode-server, VS Code Server, any of these behind Tailscale Serve or SSH port forwarding). The service listens on localhost. The network layer (SSH forward, tailnet, reverse proxy with TLS) handles reachability, and auth is a token, a password or the tailnet identity. Phones can use it through a browser, but nothing pushes a notification when an agent needs an answer.
3. **Outbound-only agent plus a rendezvous relay** (Claude Code Remote Control, Happy, the legacy Omnara wrapper, VS Code Remote Tunnels, Claude self-hosted runners). Both the machine and the phone dial out to a hosted relay, and pairing goes through an account or a QR code. The relay buffers messages for whichever side is offline and is where push notifications come from. The relay either stores readable transcripts (Anthropic, Omnara) or only ciphertext (Happy).

The tools that work on phones are all pattern 3. Pattern 1 is the only one built for "open a remote project with the full IDE". Pattern 2 sits between them: no hosted service, but no push notifications and a browser UI on the phone.

## Comparison

| Tool                            | Where the work runs                                                       | Client                                                   | Protocol                                                                           | Pairing and auth                                                                                          | Relay                                                                        | Offline behavior                                                                            |
| ------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| VS Code Remote-SSH              | Remote host: VS Code Server, workspace extensions, terminals, debuggers   | VS Code desktop (UI and UI extensions)                   | VS Code's IPC protocol over an SSH tunnel                                          | SSH keys or password; passwords are never saved                                                           | None                                                                         | Server keeps the session for a 3 h reconnection grace time                                  |
| VS Code Remote Tunnels          | Same server, started by `code tunnel`                                     | VS Code desktop or vscode.dev in a browser               | SSH inside a Microsoft dev tunnel (Azure relay)                                    | Same GitHub or Microsoft account on both ends                                                             | Yes, Microsoft dev tunnels                                                   | Machine reachable only while `code tunnel` runs; can be installed as a service              |
| Zed remote development          | Remote host: headless Zed server, language servers, tasks, terminals, git | Zed desktop (UI, Tree-sitter, unsaved buffers)           | Length-prefixed protobuf envelopes over SSH, multiplexed through one ControlMaster | SSH, prompts shown in the Zed UI; key auth recommended                                                    | None                                                                         | Server daemon survives a dropped connection; unsaved edits persist locally and are restored |
| Claude Code Remote Control      | Your machine: the `claude` process                                        | claude.ai/code in a browser, Claude iOS and Android apps | Outbound HTTPS polling plus a streaming connection through the Anthropic API       | Claude account (Pro, Max, Ultra, Team, Enterprise; no API keys); URL or QR code; optional Trusted Devices | Yes, Anthropic API; transcript stored on Anthropic servers                   | Reconnects after sleep or network loss; server mode gives up after about 10 min offline     |
| Claude self-hosted environments | Runner on your infrastructure                                             | claude.ai, mobile and desktop apps                       | Runner polls `api.anthropic.com`; session streams events over SSE                  | Environment secret for runners, session-scoped OAuth token                                                | Yes, Anthropic control plane                                                 | Lease lapses after about 60 s without polling; session requeues                             |
| Happy                           | Your machine: `happy` CLI wraps Claude Code and Codex                     | Happy iOS, Android and web apps; Happy desktop app       | Socket.IO to happy-server; end-to-end encrypted blobs                              | QR code with a one-time public key; signed challenge, no passwords                                        | Yes, happy-server (open source, self-hostable); separate push worker         | Server stores encrypted messages until both sides are back                                  |
| Omnara (legacy wrapper, 2025)   | Your machine: `omnara` Python CLI wraps Claude Code or Codex in a PTY     | Omnara web dashboard, iOS and Android apps               | REST with long polling for user input, WebSocket terminal relay                    | Omnara account, API key                                                                                   | Yes, Omnara API server and Postgres                                          | Messages persisted server-side; deprecated end of 2025                                      |
| code-server                     | Remote host: full VS Code server and extensions                           | Any browser                                              | HTTP and WebSocket                                                                 | Password in `config.yaml`, rate limited; HTTPS via your own proxy or certificate                          | None (you expose it)                                                         | Same 3 h reconnection grace as VS Code; afterwards reload                                   |
| openvscode-server               | Remote host                                                               | Any browser                                              | HTTP and WebSocket                                                                 | Optional connection token; none by default in Docker                                                      | None                                                                         | Not documented beyond upstream VS Code                                                      |
| Tailscale setups                | Wherever the service or shell runs                                        | Any Tailscale device, including phones                   | WireGuard between devices; SSH, mosh or HTTPS on top                               | Tailnet identity, ACLs; Tailscale SSH replaces SSH keys; Serve adds identity headers                      | DERP relays only when a direct path fails; traffic stays WireGuard-encrypted | Depends on the layer above; mosh survives roaming and sleep                                 |

## Tool by tool

### VS Code Remote-SSH and the VS Code Server

- **Where the work runs.** The Remote-SSH extension installs the VS Code Server on the remote host. Extensions run in one of two places: UI extensions such as themes run locally, "most extensions will reside on the SSH host". Terminals and launched debug sessions run remotely. [VS Code SSH docs]
- **Server install.** The server downloads on the remote host by default and falls back to downloading locally and copying it over the connection (`remote.SSH.localServerDownload`). [VS Code SSH docs]
- **Protocol.** Traffic goes "through the authenticated, secure SSH tunnel". The server "runs as the same user you used to sign in" and no ports need to be opened beyond SSH. [VS Code SSH docs], [VS Code Remote FAQ]
- **Auth.** Key-based SSH is recommended; passwords are prompted for and not saved. [VS Code SSH docs]
- **Offline.** In the VS Code source, the protocol keeps a disconnected session for `ReconnectionGraceTime = 3 * 60 * 60 * 1000` (3 h), overridable with `--reconnection-grace-time`. The server also accepts `--connection-token`, `--connection-token-file` and `--without-connection-token` ("Only use this if the connection is secured by other means"). [vscode ipc.net.ts], [vscode serverEnvironmentService.ts]
- **Remote Tunnels.** `code tunnel` starts the server and registers a tunnel through Microsoft dev tunnels; "VS Code will make outbound connections to a service hosted in Azure" and "doesn't set up any network listeners". "An SSH connection is created over the tunnel in order to provide end-to-end encryption" (AES-256-CTR). Both ends must sign in with the same GitHub or Microsoft account. The machine is only reachable while the tunnel runs; `code tunnel service install` keeps it up. Limit of 10 tunnels per account. [VS Code Tunnels docs]
- **License.** The server is "not intended or licensed for use by other clients", and "hosting it as a service is not allowed". It is designed for a single user. [VS Code Remote FAQ], [VS Code Server docs]

**What applies to Pragma.** The UI/workspace split is the model for "open a project over SSH": UI, theme and editor rendering stay local; PTYs, git, file watching, language servers and the coding CLIs run where the code is. The 3 h grace window is a useful precedent: the server keeps terminals alive while the client is away. Tunnels show that a relay can wrap the same server protocol without changing it. We cannot reuse the VS Code Server itself (license).

### Zed remote development

- **Where the work runs.** "On your local machine, Zed runs its UI, talks to language models, uses Tree-sitter to parse and syntax-highlight code". Source code, language servers, tasks, terminals and git auto-fetch run on the remote host in a headless Zed server. The docs say AI features work remotely but are inconsistent on whether model traffic leaves from the client or the server. [Zed remote docs]
- **Server install.** The server binary lives in `~/.zed_server` and "must exactly match the version of Zed itself". It downloads from zed.dev on the remote, or is uploaded over SSH with `upload_binary_over_ssh`. [Zed remote docs]
- **Protocol.** "The two communicate over SSH." Zed shells out to the system `ssh`, opens one ControlMaster per project, and multiplexes the Zed protocol, terminals and tasks over it. [Zed remote docs] In the source, each message is a little-endian `u32` length followed by a protobuf `Envelope` (the same `rpc::proto` messages Zed uses for collaboration). Transports exist for SSH, Docker and WSL. [zed crates/remote/src/protocol.rs], [zed crates/remote/src/transport]
- **Auth.** SSH prompts appear in the Zed UI (host key checks, key passphrases); passwords cannot be saved. [Zed remote docs]
- **Offline.** "Each connection tries to run the development server in proxy mode", which starts the daemon or reconnects to it, so "when your connection drops and is restarted, you can continue to work without interruption". Unsaved changes are persisted locally and restored on reconnect. [Zed remote docs]

**What applies to Pragma.** Zed is the closest technical match: a Rust desktop app with a headless Rust server, a typed binary protocol and pluggable byte-stream transports. Lessons for Pragma: keep the server a separate binary of the same crate graph, require an exact version match instead of a compatibility matrix, let the system `ssh` handle auth and config, and run a daemon on the remote that outlives the SSH connection so agents keep working when the laptop closes.

### Claude Code Remote Control and the Claude mobile apps

- **Where the work runs.** "Claude keeps running locally the entire time, so your code execution and filesystem access stay on your machine." The web and mobile interfaces "are a window into that local session". [Remote Control docs]
- **Client.** claude.ai/code in a browser and the Claude iOS and Android apps. Push notifications reach the phone when a task finishes or a decision is needed, configured with `/config` in the CLI. [Remote Control docs]
- **Protocol.** "Your local Claude Code session makes outbound HTTPS requests only and never opens inbound ports on your machine. When you start Remote Control, it registers with the Anthropic API and polls for work." Messages are routed "over a streaming connection", over TLS, with "multiple short-lived credentials, each scoped to a single purpose". [Remote Control docs]
- **Pairing and auth.** A Claude subscription is required; API keys are not supported. The CLI shows a URL and, in the terminal, a QR code. Sessions also appear in the session list of the same account. Trusted Devices (optional) adds per-device enrollment with a biometric step-up after 18 hours. [Remote Control docs]
- **Relay.** Yes. "The session transcript ... is stored on Anthropic servers", which keeps devices in sync and lets the session reconnect after a network drop. [Remote Control docs]
- **Offline.** If the laptop sleeps or the network drops, Claude Code reconnects automatically. In server mode it gives up after roughly 10 minutes without network; interactive sessions keep retrying. The local `claude` process must keep running; on a remote machine the docs suggest `tmux` or `screen`. Permission prompts and `AskUserQuestion` stay open until answered. [Remote Control docs]
- **Server mode.** `claude remote-control` can spawn sessions on demand, each in its own git worktree (`--spawn worktree`), up to `--capacity` (default 32). [Remote Control docs]
- **Self-hosted environments.** The same claude.ai and mobile clients can route cloud sessions to runners on your infrastructure. The runner polls `api.anthropic.com`, each session streams events over SSE, "Anthropic never connects into your network", and a lease lapses after about 60 s without polling. [Self-hosted environments docs]

**What applies to Pragma.** Claude sessions that Pragma runs in a PTY are interactive `claude` processes, so the user can already turn on `/remote-control` or `remoteControlAtStartup` for them today. That covers Claude, but not Codex or Gemini, and puts the transcript on Anthropic's servers. As design input: outbound-only connections, polling as heartbeat, short-lived scoped credentials, QR pairing, push for "needs a decision", and the worktree-per-session server mode match Pragma's model closely.

### Happy

- **Components.** A mobile app (iOS, Android, web), the `happy` CLI, a relay server (`happy-server`), a push server (`happy-push-server`, a Cloudflare Worker that "delivers push notifications via APNs/FCM"), and a newer desktop app. MIT licensed. The original CLI is now in maintenance mode; new features ship in the desktop app. [Happy repo], [Happy docs]
- **Where the work runs.** On the user's machine. "Both your phone and computer connect out to the server." [Happy how it works]
- **How it wraps the CLIs.** The CLI depends on `@anthropic-ai/claude-agent-sdk`, `socket.io-client` and `tweetnacl`. [happy-cli package.json] A session loop switches between a `local` mode, which launches interactive Claude Code in the terminal, and a `remote` mode, which drives the same session through the Agent SDK's `query()` while the phone is in control; a SessionStart hook tracks the session id. [happy-cli loop.ts], [happy-cli claudeRemote.ts] Codex is driven through a client for `codex app-server`. [happy-cli src/codex]
- **Pairing and auth.** "The CLI displays a QR code containing a one-time public key. The phone scans it and returns the account's public key, sealed so only the computer can open it." Auth is a signed challenge; "the server stores only the account's public signing key". [Happy how it works]
- **Encryption.** A 32-byte master secret is created at signup and "never leaves your phones and browsers". Each session gets a random AES-256 data key; each machine gets its own key in `~/.happy/access.key`. "The relay server can't read anything." Losing the phone without a backup makes the account unrecoverable by design. [Happy security]
- **Offline.** "The server stores messages until both devices are ready", so a phone that loses signal catches up later. [Happy how it works]
- **Design rule.** "Keep the server dumb. Don't add server features." Logic lives in the clients. The server is about 12,000 lines of TypeScript and self-hostable. [Happy how it works]

**What applies to Pragma.** Happy is the closest product match: multi-CLI, phone-first, relay that only sees ciphertext, QR pairing, a separate push service. Its local/remote handover shows the hard part: a phone cannot drive a raw TUI well, so Happy switches Claude to a structured API (Agent SDK) when the phone takes over, and uses `codex app-server` for Codex. Pragma already has a structured channel for agents (ACP, in `src-tauri/src/ai/acp/`), which can play the same role.

### Omnara

- **Legacy product (2025).** `pip install omnara` and then `omnara` started Claude Code (or `omnara --agent codex`) "synced between terminal, web, and mobile"; `omnara headless` ran without a terminal UI; `omnara serve` exposed an endpoint to launch sessions from the phone. Agents sent updates to an Omnara API server backed by PostgreSQL, a notification service pushed to the mobile app, and user answers flowed back through the API. [Omnara README at d3634b0c7e]
- **How it wrapped Claude Code.** The wrapper forked Claude Code in a PTY with Python's `pty.fork()`, wrote phone input into the PTY, and tailed Claude's JSONL session file to extract messages; questions waited on a long-polling request for user input. [Omnara claude_wrapper_v3.py] The web app connected to a WebSocket terminal relay. [Omnara relayClient.ts]
- **Deprecation.** In November 2025 Omnara stopped maintaining it: "This version was built as a wrapper around the Claude Code CLI, which became unfeasible to maintain with Claude Code's constant updates." The replacement was built on the Claude Agent SDK. [Omnara deprecation notice at 500a82ad85]
- **Today.** Omnara relaunched in August 2026 as an open-source agent control plane (Apache 2.0): its own agent loop, a REST API, Postgres event log, and an `omnarad` daemon that "connects out to Omnara", so no inbound ports are needed. It no longer markets a phone client for Claude Code or Codex. [Omnara repo], [omnara.com]

**What applies to Pragma.** Omnara's wrapper is the closest thing to what Pragma does today (CLIs in PTYs), and it failed on maintenance cost: scraping a TUI and its transcript files breaks on every CLI release. For the phone, Pragma should send structured events (ACP sessions, approvals, diffs) and treat the raw PTY stream as a secondary "show me the terminal" view. The outbound daemon of the new Omnara is the same pattern as Claude's runners.

### code-server and openvscode-server

- **code-server.** "Run VS Code on any machine anywhere and access it in the browser." Needs a Linux machine "with WebSockets enabled". MIT. [code-server repo] It binds to `127.0.0.1:8080` by default with a password from `config.yaml`, rate-limited to "two per minute plus an additional twelve per hour"; multi-user setups should use one VM per user. Reconnection grace is 10800 s (3 h); after that the window reloads. Extensions come from Open VSX. [code-server FAQ]
- **Exposure.** "We highly recommend using port forwarding via SSH to access code-server." For iPads and other devices without SSH, use Let's Encrypt with Caddy or NGINX; self-signed certificates "do not work with iPads". "Never expose code-server directly to the internet without some form of authentication and encryption." [code-server guide]
- **openvscode-server.** A minimal fork that "only adds minimal bits required to run VS Code in a server scenario". Without a connection token "anyone can access the IDE using just the hostname and port"; `--connection-token` or `--connection-token-file` adds a token. Default port 3000, host `localhost`. MIT. [openvscode-server repo]

**What applies to Pragma.** This is the "serve the existing web UI from the service" option. Pragma's frontend is React in a webview, so a browser build is conceivable, but the 3 h grace and the iPad certificate caveats show the costs: you need TLS, a token, and a way to reach the host. Without a hosted component there is no push notification when an agent waits for an answer.

### Tailscale-based setups

- **Network.** Devices talk over WireGuard. DERP servers mainly help devices find each other; "as a last resort ... devices can communicate using a DERP server as a relay", and "a DERP server blindly forwards already-encrypted traffic". [Tailscale DERP]
- **Tailscale SSH.** `tailscale set --ssh` makes `tailscaled` intercept port 22 on the tailnet address and authenticate with the tailnet identity instead of SSH keys; access is defined in the tailnet policy, check mode requires re-authentication (default every 12 h). Server side: Linux and the open-source macOS variant. [Tailscale SSH]
- **Tailscale Serve.** `tailscale serve 3000` proxies tailnet HTTPS to a local port and adds identity headers such as `Tailscale-User-Login`; the backend should listen only on localhost. Funnel is the public variant and drops identity headers. [Tailscale Serve]
- **Phone terminal setups.** The common recipe is Tailscale plus an SSH or mosh client on the phone and tmux on the host. Mosh uses SSH only to start `mosh-server`, then syncs screen state over UDP; it roams across IP changes and resumes after sleep, but only syncs the visible screen, so tmux is needed for scrollback. [mosh.org]
- **Embedding.** Tailscale published `tailscale-rs`, a Rust tsnet equivalent, in April 2026 as an "experimental preview (do not use it in production yet!)"; peer-to-peer and NAT traversal are still TODO, so traffic goes through DERP. The older `libtailscale` C library "spins up an entire Go runtime inside your process". [Tailscale tailscale-rs blog]

**What applies to Pragma.** Tailscale solves reachability and identity without Pragma running a relay: the Pragma service listens on localhost, `tailscale serve` exposes it to the user's devices, and the identity header says who is calling. It needs the user to run Tailscale on both ends and provides no push notifications. Embedding Tailscale in the Pragma binary is not production-ready yet.

## Pragma today

Relevant facts from the current code:

- The frontend reaches the backend through Tauri `invoke` and events. There are 312 `#[tauri::command]` functions in `src-tauri/src`, and PTY output reaches the UI as coalesced `pty_output` events (`src-tauri/src/modules/pty.rs`). There is no transport-neutral API yet.
- Some backend flows wait on the webview. For example, the child-session server forwards spawn, browser and extension-tool requests to the frontend as events and waits up to 15 minutes for the approval card's answer (`src-tauri/src/ai/child_sessions/server.rs`). A headless Pragma service needs those decisions to be answerable by any client.
- Pragma already runs local loopback servers with a port and token: the dev bridge (`src-tauri/src/modules/dev_bridge/server.rs`) and the child-session bridge bind `127.0.0.1:0`. These are the same shape as an openvscode-server connection token.
- Agents talk ACP (`src-tauri/src/ai/acp/`), which gives structured messages, tool calls and permission requests. That is the stream a phone needs; raw PTY bytes are the fallback.
- Tauri 2 targets iOS and Android, with official barcode-scanner and biometric plugins, though "on mobile not all of the official plugins are supported". [Tauri 2.0 announcement] A phone client could reuse Rust crypto and protocol code.

## Architecture patterns worth choosing between

### A. Headless Pragma server over SSH (Zed and VS Code Remote-SSH model)

The desktop app uploads or installs a version-matched `pragma-server` on the remote host and speaks a typed RPC protocol over the SSH channel's stdio. The server owns PTYs, worktrees, git, LSP and agents, and keeps running as a daemon when SSH drops.

- **Pros.** No relay and no account; auth, host keys and jump hosts come from the user's `~/.ssh/config`; Zed shows the approach works for a Rust app; the same protocol works over a local Unix socket, so the desktop app can talk to a local server the same way.
- **Cons.** No phone story: phones have no SSH setup and mobile OSes suspend background sockets. Needs a server binary per target OS and architecture.
- **Fits:** "open a project on another machine over SSH".

### B. Pragma service on a private network, with a web or mobile client (code-server plus Tailscale model)

The Pragma service listens on localhost with a connection token. Reachability comes from outside Pragma: SSH port forwarding, Tailscale Serve (with identity headers), or a reverse proxy with TLS. The phone uses a browser build of the UI or a Tauri mobile app pointed at the URL.

- **Pros.** No hosted Pragma infrastructure, no third party sees transcripts; quick to build on the loopback-plus-token servers Pragma already has.
- **Cons.** The user has to set up the network; certificates are fiddly on iOS without Tailscale or a real domain; no push notifications without a hosted push sender; the phone sees nothing while the host is unreachable.
- **Fits:** power users and remote machines inside one tailnet.

### C. Outbound-only Pragma service plus an end-to-end encrypted relay (Happy and Claude Remote Control model)

The Pragma service dials out to a small relay; the phone dials out to the same relay. Pairing is a QR code carrying a one-time public key. The relay stores and forwards ciphertext, queues messages while either side is offline, and triggers APNs/FCM pushes for "agent needs an answer". The relay should be open source and self-hostable, as Happy's is.

- **Pros.** Works through NAT and firewalls with zero network setup; the only pattern that delivers push notifications and offline catch-up for the phone; E2E encryption keeps code and transcripts unreadable to the relay operator.
- **Cons.** Pragma has to run (or let users self-host) a relay and a push sender, with uptime, abuse and cost questions; key management and device recovery need careful design (Happy makes a lost phone without backup unrecoverable).
- **Fits:** the phone use case.

These are not exclusive. The step common to all three is a transport-neutral Pragma API (commands plus an event stream, with approvals that any client can answer) that the Tauri webview, an SSH stdio channel, a localhost WebSocket and a relay can all carry. Zed and VS Code both run one protocol over several transports, and VS Code Tunnels wraps its SSH protocol in a relay without changing it. A likely sequence is A or B first for remote machines, then C for the phone on the same protocol, sending structured ACP-level events to the phone rather than raw terminal bytes (Omnara's lesson).

## Open points and uncertainty

- Happy's newer desktop app and "Happy Agent" runtime were not studied; only the original CLI and the docs. The exact AES mode and the QR flow details are not documented beyond what is quoted.
- Omnara's current platform has no phone client for third-party CLIs on its public pages; the legacy findings come from the git history of its repository.
- Zed's docs contradict themselves on whether LLM requests leave from the client or the server in remote sessions.
- VS Code Remote-SSH reconnect behavior comes from the source constants, not from user docs.
- Claude Code Remote Control behavior changes quickly; version numbers in its docs (v2.1.2xx to v2.1.3xx) show frequent changes. Re-check before depending on it.
- `tailscale-rs` is experimental and unaudited; embedding Tailscale in Pragma is not a near-term option.

## Sources

- [VS Code SSH docs](https://code.visualstudio.com/docs/remote/ssh)
- [VS Code Tunnels docs](https://code.visualstudio.com/docs/remote/tunnels)
- [VS Code Remote FAQ](https://code.visualstudio.com/docs/remote/faq)
- [VS Code Server docs](https://code.visualstudio.com/docs/remote/vscode-server)
- [vscode ipc.net.ts](https://github.com/microsoft/vscode/blob/main/src/vs/base/parts/ipc/common/ipc.net.ts)
- [vscode serverEnvironmentService.ts](https://github.com/microsoft/vscode/blob/main/src/vs/server/node/serverEnvironmentService.ts)
- [Zed remote docs](https://zed.dev/docs/remote-development)
- [zed crates/remote/src/protocol.rs](https://github.com/zed-industries/zed/blob/main/crates/remote/src/protocol.rs)
- [zed crates/remote/src/transport](https://github.com/zed-industries/zed/tree/main/crates/remote/src/transport)
- [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- [Self-hosted environments docs](https://code.claude.com/docs/en/self-hosted-environments)
- [Happy repo](https://github.com/slopus/happy)
- [Happy docs](https://happy.engineering/docs/)
- [Happy how it works](https://happy.engineering/docs/how-it-works/)
- [Happy security](https://happy.engineering/docs/security/)
- [happy-cli package.json](https://github.com/slopus/happy/blob/main/packages/happy-cli/package.json)
- [happy-cli loop.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/loop.ts)
- [happy-cli claudeRemote.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeRemote.ts)
- [happy-cli src/codex](https://github.com/slopus/happy/tree/main/packages/happy-cli/src/codex)
- [Omnara README at d3634b0c7e](https://github.com/omnara-ai/omnara/blob/d3634b0c7e/README.md)
- [Omnara deprecation notice at 500a82ad85](https://github.com/omnara-ai/omnara/blob/500a82ad85/README.md)
- [Omnara claude_wrapper_v3.py](https://github.com/omnara-ai/omnara/blob/d3634b0c7e/src/integrations/cli_wrappers/claude_code/claude_wrapper_v3.py)
- [Omnara relayClient.ts](https://github.com/omnara-ai/omnara/blob/d3634b0c7e/apps/web/src/lib/relayClient.ts)
- [Omnara repo](https://github.com/omnara-ai/omnara)
- [omnara.com](https://omnara.com)
- [code-server repo](https://github.com/coder/code-server)
- [code-server FAQ](https://coder.com/docs/code-server/FAQ)
- [code-server guide](https://coder.com/docs/code-server/guide)
- [openvscode-server repo](https://github.com/gitpod-io/openvscode-server)
- [Tailscale DERP](https://tailscale.com/kb/1232/derp-servers)
- [Tailscale SSH](https://tailscale.com/kb/1193/tailscale-ssh)
- [Tailscale Serve](https://tailscale.com/kb/1312/serve)
- [Tailscale tailscale-rs blog](https://tailscale.com/blog/tailscale-rs-rust-tsnet-library-preview)
- [mosh.org](https://mosh.org/)
- [Tauri 2.0 announcement](https://v2.tauri.app/blog/tauri-20/)

[VS Code SSH docs]: https://code.visualstudio.com/docs/remote/ssh
[VS Code Tunnels docs]: https://code.visualstudio.com/docs/remote/tunnels
[VS Code Remote FAQ]: https://code.visualstudio.com/docs/remote/faq
[VS Code Server docs]: https://code.visualstudio.com/docs/remote/vscode-server
[vscode ipc.net.ts]: https://github.com/microsoft/vscode/blob/main/src/vs/base/parts/ipc/common/ipc.net.ts
[vscode serverEnvironmentService.ts]: https://github.com/microsoft/vscode/blob/main/src/vs/server/node/serverEnvironmentService.ts
[Zed remote docs]: https://zed.dev/docs/remote-development
[zed crates/remote/src/protocol.rs]: https://github.com/zed-industries/zed/blob/main/crates/remote/src/protocol.rs
[zed crates/remote/src/transport]: https://github.com/zed-industries/zed/tree/main/crates/remote/src/transport
[Remote Control docs]: https://code.claude.com/docs/en/remote-control
[Self-hosted environments docs]: https://code.claude.com/docs/en/self-hosted-environments
[Happy repo]: https://github.com/slopus/happy
[Happy docs]: https://happy.engineering/docs/
[Happy how it works]: https://happy.engineering/docs/how-it-works/
[Happy security]: https://happy.engineering/docs/security/
[happy-cli package.json]: https://github.com/slopus/happy/blob/main/packages/happy-cli/package.json
[happy-cli loop.ts]: https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/loop.ts
[happy-cli claudeRemote.ts]: https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeRemote.ts
[happy-cli src/codex]: https://github.com/slopus/happy/tree/main/packages/happy-cli/src/codex
[Omnara README at d3634b0c7e]: https://github.com/omnara-ai/omnara/blob/d3634b0c7e/README.md
[Omnara deprecation notice at 500a82ad85]: https://github.com/omnara-ai/omnara/blob/500a82ad85/README.md
[Omnara claude_wrapper_v3.py]: https://github.com/omnara-ai/omnara/blob/d3634b0c7e/src/integrations/cli_wrappers/claude_code/claude_wrapper_v3.py
[Omnara relayClient.ts]: https://github.com/omnara-ai/omnara/blob/d3634b0c7e/apps/web/src/lib/relayClient.ts
[Omnara repo]: https://github.com/omnara-ai/omnara
[omnara.com]: https://omnara.com
[code-server repo]: https://github.com/coder/code-server
[code-server FAQ]: https://coder.com/docs/code-server/FAQ
[code-server guide]: https://coder.com/docs/code-server/guide
[openvscode-server repo]: https://github.com/gitpod-io/openvscode-server
[Tailscale DERP]: https://tailscale.com/kb/1232/derp-servers
[Tailscale SSH]: https://tailscale.com/kb/1193/tailscale-ssh
[Tailscale Serve]: https://tailscale.com/kb/1312/serve
[Tailscale tailscale-rs blog]: https://tailscale.com/blog/tailscale-rs-rust-tsnet-library-preview
[mosh.org]: https://mosh.org/
[Tauri 2.0 announcement]: https://v2.tauri.app/blog/tauri-20/
