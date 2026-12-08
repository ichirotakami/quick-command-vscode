# Quick Command

A VS Code extension that provides quick command buttons for the terminal. Define your frequently used commands, then execute them with a single click.

![Quick Command screenshot](images/screenshot.png)

## Features

### Sidebar Panel

A dedicated panel in the Secondary Side Bar (right side by default) displays all your configured command buttons. Buttons are organized into two sections:

- **Global** — Your commands for every project, kept in a [config folder](#configuration)
- **Workspace** — Project-specific commands from the workspace's settings

Group commands are displayed as a dropdown with inline sub-command buttons. Single commands appear as individual buttons in a flex row, optionally clustered into visual sections.

### Key Features

- **Single Command** — Send a command to the active terminal with one click
- **Multi-line Commands** — Define an array of commands to send sequentially
- **Command Groups** — Organize related commands under a collapsible group
- **Execute Control** — Choose whether commands auto-execute (press Enter) or just type into the terminal for review
- **Two-level Config** — Global commands (a config folder) + Workspace commands (project settings), displayed together
- **Sections** — Cluster related buttons together: one file per section in the config folder, or the `section` property in project settings
- **Key Presses** — Send control keys such as Ctrl+U or Ctrl+C, for example to clear the current line
- **Codicon Icons** — Full support for VS Code's built-in [codicon](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) icon library
- **Custom Icons** — Add your own icons from SVG path data (see [Custom Icons](#custom-icons))
- **Visual Indicators** — Green text/icon on buttons that act on click (auto-execute or VS Code commands), click feedback animation
- **Tooltip Preview** — Hover over any button to see the actual command(s) it will send

## Configuration

Your own buttons and custom icons live in a config folder, `~/.config/quick-command`, which the extension reads automatically. Project-specific buttons go in the workspace's settings.

| Where | Scope | Contents |
|-------|-------|----------|
| `~/.config/quick-command/` | You (all projects) | Buttons, one file per section, plus custom icons |
| `quickCommand.workspaceButtons` | Workspace | Buttons specific to the current project |
| `quickCommand.configDir` | User setting | A different config folder (default `~/.config/quick-command`) |

### The config folder

```
~/.config/quick-command/
├── config.json          display order of the command files (optional)
├── icons.json           custom icons (optional, see Custom Icons)
└── commands/
    ├── setup.json       one section of buttons
    └── git.json         another section
```

Each file in `commands/` holds an array of buttons (see [Button Properties](#button-properties)) and becomes one section in the panel, so the `section` property isn't used there (VS Code shows a warning if you add it). Comments and trailing commas are allowed, as in `settings.json`:

```jsonc
// commands/setup.json
[
  { "label": "Install", "icon": "package", "command": "npm install" },
  { "label": "Build", "icon": "tools", "command": "npm run build" },
]
```

`config.json` lists the command files in the order you want them, by name without `.json`. Files you don't list follow alphabetically:

```jsonc
{ "commands": ["setup", "git"] }
```

- **Autocomplete and validation:** VS Code checks `config.json`, `icons.json` and `commands/*.json` against their schemas while you edit, as long as the folder is called `quick-command`.
- **Live updates:** the panel updates when any of the files is saved, added or removed. If a file can't be parsed, a warning names the file (and the line, for a syntax error) and its buttons are skipped. So does a name in `config.json` with no matching file.
- **Opening the files:** **Edit Settings** in the panel's `...` menu → **Config Folder** lists the folder's files and opens the one you pick. **Reveal in Finder** (File Explorer on Windows) opens the folder itself, creating it first if it doesn't exist.
- **A different folder:** set `quickCommand.configDir` in user settings. It takes an absolute path or one starting with `~`; a relative path is resolved from your home folder. It's read from user settings only.
- **Other machines:** Settings Sync doesn't carry the folder. Copy it, or keep it in a dotfiles repository.

### Button Properties

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `label` | `string` | — | Button display text (required) |
| `icon` | `string` | `"terminal"` | [Codicon](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) icon name, or the name of a [custom icon](#custom-icons) |
| `command` | `string \| string[]` | — | Command(s) to send to terminal |
| `execute` | `boolean` | `false` | Auto-press Enter after sending |
| `vscodeCommand` | `string` | — | VS Code command ID to run instead of a terminal command (see [Running VS Code Commands](#running-vs-code-commands)) |
| `args` | `any` | — | Arguments for `vscodeCommand`; an array is spread as positional arguments |
| `section` | `string` | — | Visually clusters consecutive buttons sharing the same value (no label shown). Project settings only: in the config folder, each file is a section |
| `group` | `SubCommand[]` | — | Sub-commands (makes this a group button) |

Sub-commands support `label`, `command`, `execute`, `vscodeCommand`, and `args`.

### Examples

**Config folder** (`~/.config/quick-command/commands/npm.json`):

```jsonc
[
  { "label": "Dev", "icon": "play", "command": "npm run dev", "execute": true },
  { "label": "Build", "icon": "package", "command": "npm run build" },
  { "label": "Clear Line", "icon": "clear-all", "command": "\u0001\u000b" },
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

In the config folder, each file in `commands/` is its own section. In `quickCommand.workspaceButtons`, give consecutive buttons the same `section` value to cluster them together in the panel. The value is only an identifier and is never shown. A new cluster starts whenever the value changes, so the panel always follows the order of your array.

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

Use **Edit Settings** in the panel's `...` menu to open a file in your config folder, open project settings, or open the Codicon catalog in your browser.

## Custom Icons

Icons that aren't in the codicon library can be added in `icons.json` in the [config folder](#the-config-folder). Map a name to SVG path data, then use that name as a button's `icon`, in the config folder or in project settings:

```json
{
  "my-icon": "M12 2 L22 22 H2 Z",
  "other-icon": { "path": "M...", "viewBox": "0 0 32 32" }
}
```

- **Path data** is the value of the `d` attribute on an SVG's `<path>` element. Most icon sites let you copy an icon's SVG; take the `d` string from it. An icon made of several `<path>` elements can be combined by joining their `d` strings with a space.
- **Grid size:** a plain string is drawn on a 24×24 grid. For an icon drawn on a different grid, give its `viewBox` too, as `other-icon` does above.
- **Colour:** icons are drawn in the current text colour, like codicons, so multi-colour logos come out in a single colour.
- Custom icons appear in the sidebar panel only. An icon whose path data contains anything other than SVG path commands and numbers is ignored, and the codicon of that name is shown instead.
- The panel updates when the file is saved. Comments and trailing commas are allowed. If the file can't be parsed, a warning is shown and its icons are skipped.

## Panel Actions

The sidebar panel title bar has two action buttons:

- **Refresh** — Reload buttons from configuration
- **New Terminal** — Open a new terminal in the panel

The `...` (More Actions) menu has:

- **New Terminal in Editor Area** — Open a new terminal as an editor tab
- **Edit Settings** — Open a config folder file or project settings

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
