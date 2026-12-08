# Quick Command

VSCode extension that provides quick command buttons for the terminal. Click to send commands instantly.

## Core Features

### 1. Sidebar Panel (Secondary Side Bar)
- Webview panel registered via `viewsContainers.secondarySidebar` (right side by default; needs VS Code 1.106+). Users can still drag it elsewhere; VS Code remembers the moved location
- Renders HTML buttons using `@vscode/codicons` for icons
- Buttons split into **Global** (user-level) and **Workspace** (project-level) sections
- Group buttons display sub-commands inline with section title
- Single command buttons show in a flex-wrap row
- Green dot indicator on buttons with `execute: true`
- Click feedback animation (brief opacity change)

### 2. Status Bar Buttons
- Only shown for buttons whose `showIn` includes `"statusbar"`
- `StatusBarAlignment.Right` with high priority (10000-N) to appear on the left side of right-aligned area
- Group buttons show as dropdown (QuickPick), sub-commands whose `showIn` includes `"statusbar"` also appear individually
- Tooltip shows actual command (Markdown for groups)

### 3. Configuration

Global buttons and icons live in a config folder; project buttons in workspace settings. There are no user-level button or icon settings.

- `quickCommand.configDir` — `scope: application`, read from `globalValue` only; empty means `~/.config/quick-command` (`~` or relative to home). The folder holds optional files: `commands/*.json` (each an array of buttons and one section: the file name becomes the buttons' `section`, overriding any they carry), `config.json` (`{ "commands": [...] }`, the display order of command files, unlisted ones following alphabetically) and `icons.json` (icon name → SVG path data, string or `{ path, viewBox }`, validated against an allowlist before going into markup; rendered as inline SVG in the sidebar only). All parsed with `jsonc-parser` (comments, trailing commas); each unusable file is warned about once (`reportedFiles`, cleared on any folder change). One `FileSystemWatcher` covers the folder and is recreated when `configDir` changes.
- `quickCommand.workspaceButtons` — `scope: resource` (workspace-level, current project only), the only button setting. `section` clusters consecutive buttons here.
- Autocomplete for the folder comes from `jsonValidation` on `quick-command/{commands/*,config,icons}.json`, using `schemas/*.schema.json`, which `scripts/gen-schemas.js` generates on every build (the button schema from `quickCommand.workspaceButtons`' items, with `section` given a `deprecationMessage` so VS Code warns that it's ignored in command files). Commit the generated files; don't edit them by hand.
- No shipped default buttons: with an empty folder and no workspace buttons, the sidebar shows its empty-state message.

Button schema:
```json
{
  "label": "Dev",
  "icon": "play",
  "command": "npm run dev",
  "execute": false,
  "showIn": ["sidebar"],
  "group": [
    { "label": "Sub", "command": "cmd", "execute": true, "showIn": ["statusbar"] }
  ]
}
```

- `command`: string or string[] (multi-line, sent sequentially)
- `execute`: auto-press Enter after last line (default: false)
- `showIn`: controls sidebar / statusbar visibility; omitted means show everywhere

### 4. Panel Title Bar Actions
- Refresh button (navigation@0) — rebuilds all buttons from config
- New Terminal `+` (navigation@1) — opens a terminal in the panel
- `...` overflow menu: New Terminal in Editor Area (`1_terminal`), then Edit Settings (`2_settings`) — a picker for config folder files (`openConfigFolderFile`), revealing the config folder in Finder/File Explorer (`revealConfigFolder`, creates it if missing), project settings and the codicon listing
- `quickCommand.openPanel` focuses `quickCommand.buttonsView.focus` (not the view container), so it works after the view is dragged elsewhere

## Technical Notes

- Built with esbuild, single bundle `dist/extension.js`. `--main-fields=module,main` is required: `jsonc-parser`'s `main` is a UMD build that `require`s `./impl/*` at runtime, which breaks once bundled
- Webview passes commands via JSON serialization (not string splitting)
- Dynamic disposables managed separately from `context.subscriptions` to avoid memory leak on rebuild
- `@vscode/codicons` dist files included in VSIX via `.vscodeignore` exception
- Extension logo (knight) lives in `media/*.svg`: `knight.svg` for the view container/view, `knight-light.svg`/`knight-dark.svg` for the editor-title command icon
- Minimum VSCode version: 1.106.0 (for the `secondarySidebar` view container)
- Activation: `onStartupFinished`
- npm package name: `quick-command`
- Display name: Quick Command

## Development

```bash
npm install
npm run build        # esbuild bundle
npm run watch        # esbuild watch mode
npx @vscode/vsce package   # create .vsix
```

Press F5 to launch Extension Development Host. Use `--profile-temp` in launch.json for fresh state each debug session.
