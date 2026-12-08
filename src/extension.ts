import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';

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

// User-defined icons from icons.json in the config folder. Each maps a name to
// SVG path data, either as a bare string (24x24 grid) or `{ path, viewBox }`.
// They're drawn as inline SVG in the sidebar webview only: native UI can show
// just the icons declared statically in package.json.
type IconSetting = string | { path?: string; viewBox?: string };
type CustomIcon = { path: string; viewBox: string };

// Only accept characters that can appear in path data / a viewBox, since the
// values go straight into markup. Anything else is dropped (falls back to a
// codicon) rather than escaped.
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/;
const VIEW_BOX = /^\s*-?[\d.]+([\s,]+-?[\d.]+){3}\s*$/;

function toCustomIcon(value: IconSetting): CustomIcon | undefined {
  const { path, viewBox = '0 0 24 24' } = typeof value === 'string' ? { path: value } : value ?? {};
  if (typeof path !== 'string' || !PATH_DATA.test(path) || typeof viewBox !== 'string' || !VIEW_BOX.test(viewBox)) {
    return undefined;
  }
  return { path, viewBox };
}

// ─── Config folder ───────────────────────────────────────────
//
// Global buttons and custom icons live in a folder: ~/.config/quick-command
// by default, or `quickCommand.configDir` in user settings (an absolute path,
// one starting with `~`, or one relative to the home folder). It's read from
// user settings only, so a repo can't point it at an arbitrary folder.
//
//   config.json      { "commands": ["name", ...] }: display order of the
//                    command files; files not listed follow alphabetically
//   icons.json       { "name": "path data" | { path, viewBox } }
//   commands/*.json  one file per section, each an array of buttons
//
// Every file is optional. They're parsed as JSONC, like settings.json:
// comments and trailing commas are fine, and `//` inside strings (URLs) is
// left alone.

const DEFAULT_CONFIG_DIR = '~/.config/quick-command';

function expandHome(value: string): string {
  if (value === '~' || value.startsWith('~/')) {
    return path.join(os.homedir(), value.slice(1));
  }
  return path.resolve(os.homedir(), value);
}

function getConfigDir(): string {
  const value = vscode.workspace.getConfiguration('quickCommand').inspect<string>('configDir')?.globalValue?.trim();
  return expandHome(value || DEFAULT_CONFIG_DIR);
}

// Files already warned about, so re-rendering (theme change, refresh) doesn't
// repeat a warning. Cleared whenever something in the folder changes.
const reportedFiles = new Set<string>();

function warnOnce(file: string, reason: string) {
  if (!reportedFiles.has(file)) {
    reportedFiles.add(file);
    vscode.window.showWarningMessage(`Quick Command: couldn't read ${file}: ${reason}`);
  }
}

type Checked<T> = { value: T } | { expected: string };

// Reads a JSONC file and checks its shape. A missing file is silently skipped
// when `optional`; anything else unusable is warned about once and skipped.
function readJsoncFile<T>(file: string, check: (data: unknown) => Checked<T>, optional = true): T | undefined {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
    if (!(missing && optional)) {
      warnOnce(file, missing ? 'file not found' : (err as Error).message);
    }
    return undefined;
  }
  const errors: ParseError[] = [];
  const data: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const { error, offset } = errors[0];
    warnOnce(file, `${printParseErrorCode(error)} on line ${text.slice(0, offset).split('\n').length}`);
    return undefined;
  }
  const result = check(data);
  if ('expected' in result) {
    warnOnce(file, `expected ${result.expected}`);
    return undefined;
  }
  return result.value;
}

function isObject(data: unknown): data is Record<string, unknown> {
  return !!data && typeof data === 'object' && !Array.isArray(data);
}

function readFolderIcons(): Record<string, IconSetting> {
  return (
    readJsoncFile(path.join(getConfigDir(), 'icons.json'), (data) =>
      isObject(data)
        ? { value: data as Record<string, IconSetting> }
        : { expected: 'a JSON object mapping icon names to path data' },
    ) ?? {}
  );
}

function readCommandOrder(dir: string): string[] {
  return (
    readJsoncFile(path.join(dir, 'config.json'), (data) =>
      isObject(data) &&
      (data.commands === undefined ||
        (Array.isArray(data.commands) && data.commands.every((n) => typeof n === 'string')))
        ? { value: ((data.commands as string[] | undefined) ?? []).map((n) => n.replace(/\.json$/i, '')) }
        : { expected: 'an object whose "commands" is an array of command file names' },
    ) ?? []
  );
}

// Buttons from commands/*.json, in the order config.json gives. Each file is
// one section, so its buttons are clustered together whatever `section` they
// carry. Entries without a string `label` are skipped rather than rendered.
function readFolderButtons(): ButtonConfig[] {
  const dir = getConfigDir();
  const commandsDir = path.join(dir, 'commands');
  let names: string[];
  try {
    names = fs
      .readdirSync(commandsDir)
      .filter((f) => f.toLowerCase().endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length))
      .sort((a, b) => a.localeCompare(b));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      warnOnce(commandsDir, (err as Error).message);
    }
    return [];
  }
  const listed = readCommandOrder(dir);
  for (const name of listed) {
    if (!names.includes(name)) {
      warnOnce(path.join(commandsDir, `${name}.json`), 'listed in config.json but not found');
    }
  }
  const order = [...new Set([...listed.filter((n) => names.includes(n)), ...names])];
  return order.flatMap((name) => {
    const buttons = readJsoncFile(
      path.join(commandsDir, `${name}.json`),
      (data) =>
        Array.isArray(data)
          ? {
              value: data.filter(
                (b): b is ButtonConfig => isObject(b) && typeof b.label === 'string',
              ),
            }
          : { expected: 'a JSON array of buttons' },
      false,
    );
    return (buttons ?? []).map((b) => ({ ...b, section: name }));
  });
}

// Re-render when anything in the folder is edited, created or deleted.
// Recreated whenever `quickCommand.configDir` changes; the module-level
// disposer in context.subscriptions disposes whichever watcher is current.
let configDirWatcher: vscode.Disposable | undefined;

function watchConfigDir() {
  configDirWatcher?.dispose();
  reportedFiles.clear();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(getConfigDir()), '{config.json,icons.json,commands/*.json}'),
  );
  const onChange = () => {
    reportedFiles.clear();
    rebuildAll();
  };
  configDirWatcher = vscode.Disposable.from(
    watcher,
    watcher.onDidChange(onChange),
    watcher.onDidCreate(onChange),
    watcher.onDidDelete(onChange),
  );
}

function getCustomIcons(): Map<string, CustomIcon> {
  const icons = new Map<string, CustomIcon>();
  for (const [name, value] of Object.entries(readFolderIcons())) {
    const icon = toCustomIcon(value);
    if (icon) {
      icons.set(name, icon);
    }
  }
  return icons;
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
        `<div class="group"><div class="group-header"><span class="codicon codicon-account"></span> Global</div>${this._renderButtons(userButtons, customIcons)}</div>`,
      );
    }
    if (workspaceButtons.length > 0) {
      parts.push(
        `<div class="group"><div class="group-header"><span class="codicon codicon-folder"></span> Workspace</div>${this._renderButtons(workspaceButtons, customIcons)}</div>`,
      );
    }
    if (parts.length === 0) {
      parts.push(
        '<div class="empty">No commands configured. Add buttons to <code>~/.config/quick-command/commands/</code>, or open the <span class="codicon codicon-ellipsis"></span> menu and choose Edit Settings.</div>',
      );
    }
    // With both Global and Workspace showing, the headers get hairlines
    // (see .both in panel.html) so the two groups read as separate.
    const body = parts.length > 1 ? `<div class="both">${parts.join('')}</div>` : parts.join('');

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
        {
          label: '$(file-directory) Config Folder',
          description: getConfigDir().replace(os.homedir(), '~'),
          action: 'open-config-folder' as const,
        },
        {
          label: `$(folder-opened) ${fileManagerAction()}`,
          description: 'Open the config folder',
          action: 'reveal-config-folder' as const,
        },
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
        case 'open-workspace':
          await vscode.commands.executeCommand('workbench.action.openWorkspaceSettingsFile');
          return;
        case 'open-config-folder':
          await openConfigFolderFile();
          return;
        case 'reveal-config-folder':
          await revealConfigFolder();
          return;
        case 'open-icons':
          await vscode.commands.executeCommand('quickCommand.openIconListing');
          return;
      }
    }),
  );

  watchConfigDir();
  rebuildAll();

  context.subscriptions.push(
    { dispose: () => configDirWatcher?.dispose() },
    vscode.workspace.onDidChangeConfiguration((e) => {
      const configDirChanged = e.affectsConfiguration('quickCommand.configDir');
      if (configDirChanged) {
        watchConfigDir();
      }
      if (
        configDirChanged ||
        e.affectsConfiguration('quickCommand.workspaceButtons')
      ) {
        rebuildAll();
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      rebuildAll();
    }),
  );
}

// Global buttons come from the config folder only; project buttons from
// `quickCommand.workspaceButtons` in the workspace's settings.
function getAllButtons(): { userButtons: ButtonConfig[]; workspaceButtons: ButtonConfig[] } {
  const workspaceButtons = vscode.workspace.getConfiguration('quickCommand').get<ButtonConfig[]>('workspaceButtons', []);
  return { userButtons: readFolderButtons(), workspaceButtons };
}

// Lists the config folder's files (config.json, icons.json, commands/*.json)
// and opens the one picked.
async function openConfigFolderFile() {
  const dir = getConfigDir();
  const commandFiles = (() => {
    try {
      return fs
        .readdirSync(path.join(dir, 'commands'))
        .filter((f) => f.toLowerCase().endsWith('.json'))
        .sort((a, b) => a.localeCompare(b))
        .map((f) => path.join('commands', f));
    } catch {
      return [];
    }
  })();
  const files = ['config.json', 'icons.json', ...commandFiles].filter((f) => fs.existsSync(path.join(dir, f)));
  if (files.length === 0) {
    vscode.window.showInformationMessage(
      `Quick Command: no config files in ${dir}. Add buttons as JSON arrays in ${path.join(dir, 'commands')}/<section>.json.`,
    );
    return;
  }
  const picked = await vscode.window.showQuickPick(
    files.map((f) => ({ label: `$(${f.startsWith('commands') ? 'terminal' : 'settings'}) ${f}`, file: f })),
    { placeHolder: dir.replace(os.homedir(), '~') },
  );
  if (picked) {
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, picked.file)));
  }
}

function fileManagerAction(): string {
  switch (process.platform) {
    case 'darwin':
      return 'Reveal in Finder';
    case 'win32':
      return 'Reveal in File Explorer';
    default:
      return 'Open Containing Folder';
  }
}

// Opens the config folder itself in the OS file manager, creating it (with an
// empty commands/ inside) first if it doesn't exist yet, so there's somewhere
// to drop command files.
async function revealConfigFolder() {
  const dir = getConfigDir();
  try {
    fs.mkdirSync(path.join(dir, 'commands'), { recursive: true });
  } catch (err) {
    vscode.window.showWarningMessage(`Quick Command: couldn't create ${dir}: ${(err as Error).message}`);
    return;
  }
  const uri = vscode.Uri.file(dir);
  // Falls back to revealing the folder in its parent if the OS won't open it.
  if (!(await vscode.env.openExternal(uri))) {
    await vscode.commands.executeCommand('revealFileInOS', uri);
  }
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
