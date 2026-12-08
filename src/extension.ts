import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface Action {
  command?: string | string[];
  execute?: boolean;
  // A VS Code command ID (e.g. "git.checkout") to run instead of sending text to
  // the terminal. Takes precedence over `command`.
  vscodeCommand?: string;
  args?: unknown;
}

interface SubCommand extends Action {
  label: string;
}

interface ButtonConfig extends Action {
  label: string;
  icon?: string;
  group?: SubCommand[];
  section?: string;
}

type RunMessage =
  | { type: 'run'; command: string | string[]; execute: boolean }
  | { type: 'runVscode'; id: string; args?: unknown };

// The webview posts this message back verbatim on click, so the click handler
// never has to know what kind of action a button carries.
function messageFor(action: Action): RunMessage {
  if (action.vscodeCommand) {
    return { type: 'runVscode', id: action.vscodeCommand, args: action.args };
  }
  return { type: 'run', command: action.command || '', execute: action.execute ?? false };
}

// Green styling marks buttons that take effect on click: terminal commands
// with `execute: true`, and VS Code commands.
function isExec(action: Action): boolean {
  return !!action.vscodeCommand || !!action.execute;
}

// User-defined icons from `quickCommand.icons` (global) and
// `quickCommand.workspaceIcons` (project). Each maps a name to SVG path data,
// either as a bare string (24x24 grid) or `{ path, viewBox }`. They're drawn
// as inline SVG in the sidebar webview only: native UI can show just the icons
// declared statically in package.json.
type IconSetting = string | { path?: string; viewBox?: string };
type CustomIcon = { path: string; viewBox: string };

// Workspace settings come from the repo's .vscode/settings.json, so only
// accept characters that can appear in path data / a viewBox. Anything else is
// dropped (falls back to a codicon) rather than escaped into markup.
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/;
const VIEW_BOX = /^\s*-?[\d.]+([\s,]+-?[\d.]+){3}\s*$/;

function toCustomIcon(value: IconSetting): CustomIcon | undefined {
  const { path, viewBox = '0 0 24 24' } = typeof value === 'string' ? { path: value } : value ?? {};
  if (typeof path !== 'string' || !PATH_DATA.test(path) || typeof viewBox !== 'string' || !VIEW_BOX.test(viewBox)) {
    return undefined;
  }
  return { path, viewBox };
}

// Icons can also live in a separate JSON file (same format as the settings),
// named by `quickCommand.iconsFile` (global; `~` or relative to the home
// folder) and `quickCommand.workspaceIconsFile` (project; relative to the
// first workspace folder).
function getIconFilePaths(): { global?: string; workspace?: string } {
  const config = vscode.workspace.getConfiguration('quickCommand');
  const resolve = (setting: string | undefined, base: string | undefined): string | undefined => {
    const value = setting?.trim();
    if (!value || !base) {
      return undefined;
    }
    if (value === '~' || value.startsWith('~/')) {
      return path.join(os.homedir(), value.slice(1));
    }
    return path.resolve(base, value);
  };
  return {
    global: resolve(config.inspect<string>('iconsFile')?.globalValue, os.homedir()),
    workspace: resolve(config.get<string>('workspaceIconsFile'), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath),
  };
}

// Problems already reported, so re-rendering (theme change, refresh) doesn't
// repeat the same warning.
const reportedIconFileErrors = new Set<string>();

function readIconsFile(file: string | undefined): Record<string, IconSetting> {
  if (!file) {
    return {};
  }
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      reportedIconFileErrors.delete(file);
      return data as Record<string, IconSetting>;
    }
    throw new Error('expected a JSON object mapping icon names to path data');
  } catch (err) {
    if (!reportedIconFileErrors.has(file)) {
      reportedIconFileErrors.add(file);
      const reason = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'file not found' : (err as Error).message;
      vscode.window.showWarningMessage(`Quick Command: couldn't read icons file ${file}: ${reason}`);
    }
    return {};
  }
}

function getCustomIcons(): Map<string, CustomIcon> {
  const config = vscode.workspace.getConfiguration('quickCommand');
  const files = getIconFilePaths();
  const sources: Record<string, IconSetting>[] = [
    readIconsFile(files.global),
    config.inspect<Record<string, IconSetting>>('icons')?.globalValue ?? {},
    readIconsFile(files.workspace),
    config.get<Record<string, IconSetting>>('workspaceIcons', {}),
  ];
  const icons = new Map<string, CustomIcon>();
  // Later sources override earlier ones: project over global, and a setting
  // over the file at the same level.
  for (const source of sources) {
    for (const [name, value] of Object.entries(source)) {
      const icon = toCustomIcon(value);
      if (icon) {
        icons.set(name, icon);
      }
    }
  }
  return icons;
}

// Re-render when an icons file is edited, created or deleted. Recreated
// whenever the file settings change; kept out of context.subscriptions so
// replacing them doesn't pile up disposables.
let iconFileWatchers: vscode.Disposable[] = [];

function watchIconFiles() {
  iconFileWatchers.forEach((d) => d.dispose());
  iconFileWatchers = [];
  const { global, workspace } = getIconFilePaths();
  for (const file of [global, workspace]) {
    if (!file) {
      continue;
    }
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file)),
    );
    const onChange = () => {
      reportedIconFileErrors.delete(file);
      rebuildAll();
    };
    iconFileWatchers.push(watcher, watcher.onDidChange(onChange), watcher.onDidCreate(onChange), watcher.onDidDelete(onChange));
  }
}

function renderIcon(name: string, customIcons: Map<string, CustomIcon>): string {
  const custom = customIcons.get(name);
  if (custom) {
    return `<svg class="custom-icon" viewBox="${escHtml(custom.viewBox)}" fill="currentColor" overflow="visible" xmlns="http://www.w3.org/2000/svg"><path d="${escHtml(custom.path)}"/></svg>`;
  }
  return `<span class="codicon codicon-${escHtml(name)}"></span>`;
}

// ─── WebviewView Provider ────────────────────────────────────

class QuickCommandViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'quickCommand.buttonsView';
  private _view?: vscode.WebviewView;

  constructor(private readonly _context: vscode.ExtensionContext) {}

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
      ],
    };

    webviewView.webview.onDidReceiveMessage((msg: RunMessage) => {
      if (msg.type === 'run') {
        sendToTerminal(msg.command, msg.execute);
      } else if (msg.type === 'runVscode') {
        runVscodeCommand(msg.id, msg.args);
      }
    });

    this.refresh();
  }

  refresh() {
    if (!this._view) {
      return;
    }
    this._view.webview.html = this._getHtml();
  }

  private _renderButtons(buttons: ButtonConfig[], customIcons: Map<string, CustomIcon>): string {
    const blocks: string[] = [];
    let singleBtns: string[] = [];
    // Consecutive buttons sharing the same `section` get clustered under one
    // header; a new header starts whenever the section value changes (including
    // dropping back to no section), so array order is always what you see.
    let currentSection: string | undefined;
    const flushSingles = () => {
      if (singleBtns.length > 0) {
        blocks.push(`<div class="section"><div class="btn-row">${singleBtns.join('')}</div></div>`);
        singleBtns = [];
      }
    };

    buttons.forEach((btn) => {
      if (btn.section !== currentSection) {
        flushSingles();
        currentSection = btn.section;
      }
      if (btn.group) {
        const subItems = btn.group
          .map((sub) => {
            const msgJson = JSON.stringify(messageFor(sub));
            return `<div class="dropdown-item ${isExec(sub) ? 'dropdown-item-exec' : ''}" data-msg='${escAttr(msgJson)}' data-tooltip="${escHtml(tooltipFor(sub))}">${escHtml(sub.label)}</div>`;
          })
          .join('');
        if (subItems) {
          singleBtns.push(`
            <div class="dropdown-wrapper">
              <button class="btn dropdown-toggle">
                ${renderIcon(btn.icon || 'list-flat', customIcons)}
                ${escHtml(btn.label)}
                <span class="codicon codicon-chevron-down toggle-arrow"></span>
              </button>
              <div class="dropdown-menu">${subItems}</div>
            </div>`);
        }
      } else {
        const msgJson = JSON.stringify(messageFor(btn));
        singleBtns.push(`
          <button class="btn ${isExec(btn) ? 'btn-exec' : ''}" data-msg='${escAttr(msgJson)}' data-tooltip="${escHtml(tooltipFor(btn))}">
            ${renderIcon(btn.icon || (btn.vscodeCommand ? 'vscode' : 'terminal'), customIcons)}
            ${escHtml(btn.label)}
          </button>`);
      }
    });
    flushSingles();
    return blocks.join('');
  }

  private _getHtml(): string {
    const codiconsUri = this._view!.webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'),
    );
    const { userButtons, workspaceButtons } = getAllButtons();
    const customIcons = getCustomIcons();

    const parts: string[] = [];
    if (userButtons.length > 0) {
      parts.push(
        `<div class="group-header"><span class="codicon codicon-account"></span> Global</div>${this._renderButtons(userButtons, customIcons)}`,
      );
    }
    if (workspaceButtons.length > 0) {
      parts.push(
        `<div class="group-header"><span class="codicon codicon-folder"></span> Workspace</div>${this._renderButtons(workspaceButtons, customIcons)}`,
      );
    }
    if (parts.length === 0) {
      parts.push(
        '<div class="empty">No commands configured. Open the <span class="codicon codicon-ellipsis"></span> menu and choose Edit Settings.</div>',
      );
    }
    const body = parts.join('<div class="divider thick"></div>');

    const templatePath = path.join(this._context.extensionPath, 'src', 'panel.html');
    const template = fs.readFileSync(templatePath, 'utf8');
    return template.replace('{{codiconsUri}}', codiconsUri.toString()).replace('{{body}}', body);
  }
}

function escHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Control characters (e.g. "\u0015" for Ctrl+U) are invisible in a tooltip, so
// show them as key names: "\u0001\u000b" → "Ctrl+A Ctrl+K".
const NAMED_KEYS: Record<string, string> = { '\t': 'Tab', '\n': 'Enter', '\r': 'Enter', '\x1b': 'Esc', '\x7f': 'Backspace' };

function keyName(ch: string): string | undefined {
  if (NAMED_KEYS[ch]) {
    return NAMED_KEYS[ch];
  }
  const code = ch.charCodeAt(0);
  if (code < 0x20) {
    // 0x00 is Ctrl+@, 0x01–0x1a are Ctrl+A–Z, 0x1c–0x1f are Ctrl+\ ] ^ _
    return `Ctrl+${String.fromCharCode(code + 0x40)}`;
  }
  return undefined;
}

function displayLine(line: string): string {
  const parts: string[] = [];
  let text = '';
  for (const ch of line) {
    const key = keyName(ch);
    if (key) {
      if (text) {
        parts.push(text);
        text = '';
      }
      parts.push(key);
    } else {
      text += ch;
    }
  }
  if (text) {
    parts.push(text);
  }
  return parts.join(' ');
}

function tooltipFor(action: Action): string {
  if (action.vscodeCommand) {
    return `VS Code: ${action.vscodeCommand}`;
  }
  const lines = Array.isArray(action.command) ? action.command : [action.command || ''];
  return lines.map(displayLine).join(' && ');
}

function escAttr(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ─── Main ────────────────────────────────────────────────────

let viewProvider: QuickCommandViewProvider;

export function activate(context: vscode.ExtensionContext) {
  viewProvider = new QuickCommandViewProvider(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(QuickCommandViewProvider.viewType, viewProvider, {
      // Keep the webview alive while hidden so it exists when the view is shown
      // again and can take focus (otherwise focus stays on the tab, showing the focus ring).
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('quickCommand.openIconListing', () => {
      vscode.env.openExternal(
        vscode.Uri.parse('https://code.visualstudio.com/api/references/icons-in-labels#icon-listing'),
      );
    }),
    vscode.commands.registerCommand('quickCommand.refreshButtons', () => {
      rebuildAll();
    }),
    vscode.commands.registerCommand('quickCommand.newTerminal', () => {
      vscode.window.createTerminal().show();
    }),
    vscode.commands.registerCommand('quickCommand.newTerminalInEditor', () => {
      vscode.window.createTerminal({ location: vscode.TerminalLocation.Editor }).show();
    }),
    vscode.commands.registerCommand('quickCommand.openPanel', () => {
      // Focus the view itself rather than its original container, so this still
      // works after the user drags the view into the panel or secondary sidebar.
      vscode.commands.executeCommand(`${QuickCommandViewProvider.viewType}.focus`);
    }),
    vscode.commands.registerCommand('quickCommand.openSettings', async () => {
      const items = [
        { label: '$(account) Global Settings', description: 'quickCommand.buttons', action: 'open-user' as const },
        {
          label: '$(folder) Project Settings',
          description: 'quickCommand.workspaceButtons',
          action: 'open-workspace' as const,
        },
        {
          label: 'Browse Icons $(link-external)',
          description: 'Open the VS Code codicon icon listing in your browser',
          action: 'open-icons' as const,
        },
      ];
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Open settings or browse the codicon catalog',
      });
      if (!picked) {
        return;
      }
      switch (picked.action) {
        case 'open-user':
          await openSettingsJson('user');
          return;
        case 'open-workspace':
          await openSettingsJson('workspace');
          return;
        case 'open-icons':
          await vscode.commands.executeCommand('quickCommand.openIconListing');
          return;
      }
    }),
  );

  watchIconFiles();
  rebuildAll();

  context.subscriptions.push(
    { dispose: () => iconFileWatchers.forEach((d) => d.dispose()) },
    vscode.workspace.onDidChangeConfiguration((e) => {
      const iconFilesChanged =
        e.affectsConfiguration('quickCommand.iconsFile') || e.affectsConfiguration('quickCommand.workspaceIconsFile');
      if (iconFilesChanged) {
        reportedIconFileErrors.clear();
        watchIconFiles();
      }
      if (
        iconFilesChanged ||
        e.affectsConfiguration('quickCommand.buttons') ||
        e.affectsConfiguration('quickCommand.workspaceButtons') ||
        e.affectsConfiguration('quickCommand.icons') ||
        e.affectsConfiguration('quickCommand.workspaceIcons')
      ) {
        rebuildAll();
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      rebuildAll();
    }),
    // The project icons file is relative to the first workspace folder.
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      watchIconFiles();
      rebuildAll();
    }),
  );
}

function getAllButtons(): { userButtons: ButtonConfig[]; workspaceButtons: ButtonConfig[] } {
  const config = vscode.workspace.getConfiguration('quickCommand');
  const inspected = config.inspect<ButtonConfig[]>('buttons');
  // Use globalValue if user has set it, otherwise fall back to defaultValue
  const userButtons = inspected?.globalValue ?? inspected?.defaultValue ?? [];
  const workspaceButtons = config.get<ButtonConfig[]>('workspaceButtons', []);
  return { userButtons, workspaceButtons };
}

async function openSettingsJson(target: 'user' | 'workspace') {
  if (target === 'user') {
    await vscode.commands.executeCommand('workbench.action.openSettingsJson', {
      revealSetting: { key: 'quickCommand.buttons' },
    });
    return;
  }
  await vscode.commands.executeCommand('workbench.action.openWorkspaceSettingsFile');
}

function rebuildAll() {
  viewProvider?.refresh();
}

function sendToTerminal(command: string | string[], execute = false) {
  let terminal = vscode.window.activeTerminal;
  if (!terminal) {
    terminal = vscode.window.createTerminal();
  }
  terminal.show(false);
  const lines = Array.isArray(command) ? command : [command];
  lines.forEach((line, i) => {
    const addNewLine = i < lines.length - 1 ? true : execute;
    terminal!.sendText(line, addNewLine);
  });
}

async function runVscodeCommand(id: string, args: unknown) {
  try {
    if (args === undefined) {
      await vscode.commands.executeCommand(id);
    } else {
      // An array is spread into positional arguments; anything else is passed as one.
      await vscode.commands.executeCommand(id, ...(Array.isArray(args) ? args : [args]));
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Quick Command: failed to run "${id}": ${reason}`);
  }
}

export function deactivate() {
}
