# A Pragma service that every client reaches through one protocol

The desktop app, a remote machine and a phone must reach the same agents, but today the webview holds session state and makes decisions (approvals, prompt delivery, handoff) that a phone could never answer while the desktop window is closed. So a Pragma service in Rust owns everything that runs and decides (PTYs, ACP agents, worktrees and Git, processes, language servers, Pragma's MCP server, session state, approvals), and every client, the desktop app included, talks to it only through one versioned JSON-RPC 2.0 protocol of commands and an event stream that runs over in-process calls, SSH stdio, a WebSocket or a relay.

## Considered options

- **Keep the webview in charge and add remote access on top.** Rejected: every decision that waits on the window blocks a headless or phone client.
- **One transport per use case** (SSH for remote, a relay for the phone, Tauri IPC locally). Taken only as transports under the same protocol, the way Zed and VS Code run one protocol over several transports.
- **For the phone: a service on a private network (Tailscale, code-server style).** Kept as a by-product of the WebSocket transport, but not the main path: it needs network setup and cannot send push notifications.

## Consequences

- Remote machines get a version-matched `pragma-server` installed over SSH that keeps running when the connection drops; auth comes from the user's SSH config.
- The phone pairs by QR code with a one-time public key and talks through an end-to-end encrypted, open-source, self-hostable relay that only sees ciphertext and sends push notifications. Each device can be revoked.
- For first-class coding CLIs the service turns the CLI's transcript and attention signals into structured events, so the phone shows terminal agents too and answers by typing into the PTY. Other CLIs show status and the raw terminal.
- The phone client is a Tauri 2 mobile app sharing the Rust protocol and crypto code.
- Before 1.0 only the split happens; the protocol stays internal until the remote server or the phone ships.
