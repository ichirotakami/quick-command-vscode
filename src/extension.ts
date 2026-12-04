import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import iconManifest from './icons/manifest.json';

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

// Brand icons that codicons doesn't cover. Defined once in src/icons/manifest.json
// (path data + font codepoint) and consumed from there both here and by
// scripts/build-icons.py, which regenerates media/fonts/quick-command-icons.woff
// and package.json's `contributes.icons` from the same file — see AGENTS.md.
// Rendered as inline SVG in the sidebar webview; also contributed as a font via
// `contributes.icons` in package.json (id below) so `$(themeIconId)` works in
// native UI like the status bar.
const CUSTOM_ICONS: Record<string, { svgPath: string; themeIconId: string }> = Object.fromEntries(
  Object.entries(iconManifest).map(([key, icon]) => [
    key,
    { svgPath: `<path d="${icon.svgPath}"/>`, themeIconId: icon.themeIconId },
  ]),
);

function renderIcon(name: string): string {
  const custom = CUSTOM_ICONS[name];
  if (custom) {
    return `<svg class="custom-icon" viewBox="0 0 24 24" fill="currentColor" overflow="visible" xmlns="http://www.w3.org/2000/svg">${custom.svgPath}</svg>`;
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

  private _renderButtons(buttons: ButtonConfig[]): string {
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
                ${renderIcon(btn.icon || 'list-flat')}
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
            ${renderIcon(btn.icon || (btn.vscodeCommand ? 'vscode' : 'terminal'))}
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

    const parts: string[] = [];
    if (userButtons.length > 0) {
      parts.push(
        `<div class="group-header"><span class="codicon codicon-account"></span> Global</div>${this._renderButtons(userButtons)}`,
      );
    }
    if (workspaceButtons.length > 0) {
      parts.push(
        `<div class="group-header"><span class="codicon codicon-folder"></span> Workspace</div>${this._renderButtons(workspaceButtons)}`,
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

  rebuildAll();

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('quickCommand.buttons') || e.affectsConfiguration('quickCommand.workspaceButtons')) {
        rebuildAll();
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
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
