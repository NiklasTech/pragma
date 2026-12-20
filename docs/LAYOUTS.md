# Layouts

A layout describes an agents tab: which panes it has, how large they are and what each one starts. Build one under **Build a layout** (new tab menu, pane layout menu, the start page or the command palette), or save the tab you have with **Save tab as layout**. Opening a layout adds a new tab and starts every pane.

From the tab menu, terminals run in the folder and agents follow the project setting for writing sessions. The **new** dialog lets you choose: with **New worktree**, a single agent shares the worktree with the terminals beside it, and several agents get one each while the terminals stay in the folder.

A layout is either yours (`Only me`, kept on this computer) or the project's. Project layouts are files in `.pragma/layouts/`, so a team shares them through the repository. Pragma reads them in trusted folders only, and a layout starts nothing before you open it.

## File format

```json
{
  "version": 1,
  "name": "Web work",
  "layout": {
    "direction": "horizontal",
    "sizes": [40, 60],
    "children": [
      {
        "direction": "vertical",
        "children": [
          { "start": "shell", "name": "Dev server", "command": "npm run dev" },
          { "start": "shell" }
        ]
      },
      { "start": "cli", "cli": "anthropic-claude", "view": "chat" }
    ]
  }
}
```

A node is a split or a pane. A split has a `direction` (`horizontal` puts its children side by side, `vertical` stacks them), at least two `children`, and optional `sizes` in proportion to each other. A layout has at most 8 panes.

| `start`   | Fields                  | What the pane shows                                                             |
| --------- | ----------------------- | ------------------------------------------------------------------------------- |
| `shell`   | `name?`, `command?`     | A terminal; the command is one line and runs once the shell is ready            |
| `cli`     | `cli`, `name?`, `view?` | A coding CLI by its id, in its terminal or with `"view": "chat"` in Pragma chat |
| `live`    | `path?`                 | A page or folder on the live server; the project folder without a path          |
| `preview` | `path`                  | A Markdown or HTML file that follows its changes                                |
| `browser` | `url`                   | An http or https address                                                        |
| `empty`   |                         | Nothing yet                                                                     |

Paths are relative to the project and cannot leave it. Accounts and panes of other repositories exist on one computer only, so they are part of your own layouts and left out of project files. A file Pragma cannot read is listed in the layout editor with the reason.
