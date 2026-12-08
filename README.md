# Quick Command

A VS Code extension that provides quick command buttons for the terminal. Define your frequently used commands, then execute them with a single click.

![Quick Command screenshot](images/screenshot.png)

## Features

### Sidebar Panel

A dedicated sidebar panel in the Activity Bar displays all your configured command buttons. Buttons are organized into two sections:

- **Global** — User-level commands shared across all projects
- **Workspace** — Project-specific commands for the current workspace

Group commands are displayed as a dropdown with inline sub-command buttons. Single commands appear as individual buttons in a flex row, optionally clustered into visual sections.

### Key Features

- **Single Command** — Send a command to the active terminal with one click
- **Multi-line Commands** — Define an array of commands to send sequentially
- **Command Groups** — Organize related commands under a collapsible group
- **Execute Control** — Choose whether commands auto-execute (press Enter) or just type into the terminal for review
- **Two-level Config** — Global commands (user settings) + Workspace commands (project settings), merged and displayed together
- **Sections** — Cluster related buttons together with the `section` property
- **Key Presses** — Send control keys such as Ctrl+U or Ctrl+C, for example to clear the current line
- **Codicon Icons** — Full support for VS Code's built-in [codicon](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) icon library
- **Custom Icons** — Add your own icons from SVG path data (see [Custom Icons](#custom-icons))
- **Visual Indicators** — Green text/icon on buttons that act on click (auto-execute or VS Code commands), click feedback animation
- **Tooltip Preview** — Hover over any button to see the actual command(s) it will send

## Configuration

Quick Command uses two configuration keys:

| Key | Scope | Description |
|-----|-------|-------------|
| `quickCommand.buttons` | User (global) | Commands shared across all projects |
| `quickCommand.workspaceButtons` | Workspace | Commands specific to the current project |
| `quickCommand.icons` | User (global) | Custom icons available in all projects |
| `quickCommand.workspaceIcons` | Workspace | Custom icons for the current project only |
| `quickCommand.iconsFile` | User (global) | Path to a JSON file of custom icons for all projects |
| `quickCommand.workspaceIconsFile` | Workspace | Path to a JSON file of custom icons for the current project |

### Button Properties

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `label` | `string` | — | Button display text (required) |
| `icon` | `string` | `"terminal"` | [Codicon](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) icon name, or the name of a [custom icon](#custom-icons) |
| `command` | `string \| string[]` | — | Command(s) to send to terminal |
| `execute` | `boolean` | `false` | Auto-press Enter after sending |
| `vscodeCommand` | `string` | — | VS Code command ID to run instead of a terminal command (see [Running VS Code Commands](#running-vs-code-commands)) |
| `args` | `any` | — | Arguments for `vscodeCommand`; an array is spread as positional arguments |
| `section` | `string` | — | Visually clusters consecutive buttons sharing the same value (no label shown) |
| `group` | `SubCommand[]` | — | Sub-commands (makes this a group button) |

Sub-commands support `label`, `command`, `execute`, `vscodeCommand`, and `args`.

### Examples

**User Settings** (`settings.json`):

```json
{
  "quickCommand.buttons": [
    {
      "label": "Dev",
      "icon": "play",
      "command": "npm run dev",
      "execute": true,
      "section": "npm"
    },
    {
      "label": "Build",
      "icon": "package",
      "command": "npm run build",
      "section": "npm"
    },
    {
      "label": "Clear Line",
      "icon": "clear-all",
      "command": "\u0001\u000b"
    },
    {
      "label": "Git",
      "icon": "git-merge",
      "group": [
        { "label": "Pull", "command": "git pull", "execute": true },
        { "label": "Push", "command": "git push", "execute": true },
        { "label": "Status", "command": "git status" },
        { "label": "Branches", "vscodeCommand": "git.checkout" }
      ]
    }
  ]
}
```

**Workspace Settings** (`.vscode/settings.json`):

```json
{
  "quickCommand.workspaceButtons": [
    {
      "label": "Setup",
      "icon": "tools",
      "command": ["git pull", "npm install", "npm run build"],
      "execute": true
    },
    {
      "label": "Deploy",
      "icon": "rocket",
      "group": [
        { "label": "Staging", "command": "./deploy.sh staging", "execute": true },
        { "label": "Production", "command": "./deploy.sh prod" }
      ]
    }
  ]
}
```

### Multi-line Commands

Use a string array to send multiple commands sequentially:

```json
{
  "label": "Full Setup",
  "icon": "tools",
  "command": ["git pull", "npm install", "npm run build"],
  "execute": true
}
```

When `execute` is `true`, all lines are sent with Enter. When `false`, the last line is typed without Enter so you can review before executing.

### Execute Control

- `"execute": false` (default) — Command is typed into the terminal but not executed. You press Enter manually.
- `"execute": true` — Command is sent and executed immediately.

Buttons with `execute: true` show in green in the sidebar panel, as do buttons that run a VS Code command (`vscodeCommand`), since both take effect as soon as you click.

### Sections

Give consecutive buttons the same `section` value to cluster them together in the panel. The value is only an identifier and is never shown. A new cluster starts whenever the value changes, so the panel always follows the order of your array.

```json
[
  { "label": "Dev", "command": "npm run dev", "section": "npm" },
  { "label": "Build", "command": "npm run build", "section": "npm" },
  { "label": "Pull", "command": "git pull", "section": "git" },
  { "label": "Push", "command": "git push", "section": "git" }
]
```

### Sending Control Keys

A command can contain control characters, written as `\uXXXX` escapes in JSON. The terminal receives them as if you had pressed the keys, so a button can clear the current line, cancel a command, and so on. Leave `execute` as `false` for these.

```json
{
  "label": "Clear Line",
  "icon": "clear-all",
  "command": "\u0001\u000b"
}
```

Tooltips show these characters by name, so the button above shows `Ctrl+A Ctrl+K`.

### Running VS Code Commands

Set `vscodeCommand` to run any VS Code command instead of sending text to the terminal, such as the branch picker that **Git: Checkout to...** opens:

```json
{
  "label": "Branches",
  "icon": "git-branch",
  "vscodeCommand": "git.checkout"
}
```

To find a command's ID, open **Keyboard Shortcuts** (`Cmd+K Cmd+S` / `Ctrl+K Ctrl+S`), right-click the command and choose **Copy Command ID**. If a button has both `vscodeCommand` and `command`, it runs `vscodeCommand`. Without an `icon`, these buttons show the VS Code logo, and the tooltip shows `VS Code: <command ID>`.

Some commands take arguments, which you pass with `args`. For example, `workbench.action.openSettings` accepts a search query, so this button opens the Settings editor filtered to this extension's settings:

```json
{
  "label": "QC Settings",
  "icon": "settings-gear",
  "vscodeCommand": "workbench.action.openSettings",
  "args": "quickCommand"
}
```

How `args` is passed:

- A single value (string, number, object) is passed as the command's only argument.
- An array is spread into separate arguments: `"args": ["a", "b"]` runs the command with `"a"` and `"b"`.
- If a command expects one argument that is itself an array, wrap it in another array: `"args": [["a", "b"]]`.

Use **Edit Settings** in the panel's `...` menu to jump to global or project settings, or open the Codicon catalog in your browser.

## Custom Icons

Icons that aren't in the codicon library can be added in settings. Map a name to SVG path data, then use that name as a button's `icon`:

```json
"quickCommand.icons": {
  "my-icon": "M12 2 L22 22 H2 Z"
},
"quickCommand.buttons": [
  { "label": "Run", "icon": "my-icon", "command": "..." }
]
```

- **Path data** is the value of the `d` attribute on an SVG's `<path>` element. Most icon sites let you copy an icon's SVG; take the `d` string from it. An icon made of several `<path>` elements can be combined by joining their `d` strings with a space.
- **Grid size:** a plain string is drawn on a 24×24 grid. For an icon drawn on a different grid, give its `viewBox` too: `"my-icon": { "path": "M...", "viewBox": "0 0 32 32" }`.
- **Colour:** icons are drawn in the current text colour, like codicons, so multi-colour logos come out in a single colour.
- **Global or project:** `quickCommand.icons` (user settings) applies to every project; `quickCommand.workspaceIcons` (project settings) applies to the current project only and overrides a global icon of the same name.
- Custom icons appear in the sidebar panel only. An icon whose path data contains anything other than SVG path commands and numbers is ignored, and the codicon of that name is shown instead.

### Keeping icons in a separate file

Path data is long, so many icons can crowd `settings.json`. Instead, put them in a JSON file in the same format and point a setting at it:

```json
"quickCommand.iconsFile": "~/.config/quick-command/icons.json"
```

```json
{
  "my-icon": "M12 2 L22 22 H2 Z",
  "other-icon": { "path": "M...", "viewBox": "0 0 32 32" }
}
```

- `quickCommand.iconsFile` (user settings) takes an absolute path or one starting with `~`; a relative path is resolved from your home folder.
- `quickCommand.workspaceIconsFile` (project settings) is resolved from the workspace folder, so the file can be committed with the project, for example `.vscode/quick-command-icons.json`.
- The panel updates when the file is saved. If the file is missing or isn't valid JSON, a warning is shown and its icons are skipped.
- When the same name is defined in several places, the later one in this list wins: global file, `quickCommand.icons`, project file, `quickCommand.workspaceIcons`.

## Panel Actions

The sidebar panel title bar has two action buttons:

- **Refresh** — Reload buttons from configuration
- **New Terminal** — Open a new terminal in the panel

The `...` (More Actions) menu has:

- **New Terminal in Editor Area** — Open a new terminal as an editor tab
- **Edit Settings** — Open Quick Command settings

## Common Codicon Icons

| Icon | Name | Icon | Name |
|------|------|------|------|
| ▶ | `play` | ■ | `debug-stop` |
| 📦 | `package` | 🧪 | `beaker` |
| 🚀 | `rocket` | ⚙ | `gear` |
| 🔀 | `git-merge` | 📋 | `output` |
| ⚡ | `zap` | 🔧 | `tools` |

Full list: [VS Code Codicon Reference](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing)

## License

Apache License 2.0 — see [LICENSE.md](LICENSE.md).
