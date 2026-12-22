import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { SymbolIndex } from './core/index';
import { GocSymbol, SymbolKind, parseSymbols } from './core/parser';
import { detectContext } from './core/context';
import { findIncludeAt, findIncludeDirectives, getIncludeSearchDirs, getProjectDirs, getSdkRoot, resolveIncludePath } from './extension';

interface KeywordLike { keyword: string; syntax: string; description: string; seeAlso: string }

const SOURCE_EXT = /\.(goh|h|goc)$/i;
const MAX_FILES = 20000;
const MAX_INCLUDE_DEPTH = 6;
const MAX_GENERAL_ITEMS = 300;

function cfg() {
  return vscode.workspace.getConfiguration('geos-goc');
}

async function walk(dir: string, exclude: Set<string>, out: Set<string>): Promise<void> {
  if (out.size >= MAX_FILES) { return; }
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!exclude.has(e.name)) { await walk(full, exclude, out); }
    } else if (SOURCE_EXT.test(e.name)) {
      out.add(full);
    }
  }
}

class IndexManager {
  readonly index = new SymbolIndex();
  private followed = new Set<string>();
  private building: Promise<void> | undefined;
  private status: vscode.StatusBarItem;
  private sdkDirs: string[] = [];

  constructor() {
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
    this.status.command = 'geos-goc.rebuildIndex';
  }

  dispose() { this.status.dispose(); }

  updateStatus(editor: vscode.TextEditor | undefined, busy = false) {
    if (!editor || editor.document.languageId !== 'goc') {
      this.status.hide();
      return;
    }
    if (busy) {
      this.status.text = '$(sync~spin) GEOS: building symbol index…';
      this.status.tooltip = undefined;
    } else if (this.sdkDirs.length === 0) {
      this.status.text = '$(warning) GEOS: SDK not found';
      this.status.tooltip = 'The environment variable for the SDK root directory (default: ROOT_DIR) is not set, or the include directory does not exist. Click to rebuild the symbol index.';
    } else {
      this.status.text = `$(symbol-class) GEOS: ${this.index.symbolCount} symbols`;
      this.status.tooltip = `${this.index.fileCount} files indexed. Click to rebuild the symbol index.`;
    }
    this.status.show();
  }

  rebuild(): Promise<void> {
    if (!this.building) {
      this.building = this.doRebuild().finally(() => { this.building = undefined; });
    }
    return this.building;
  }

  async whenReady(): Promise<void> {
    if (this.building) { await this.building; }
  }

  private async doRebuild(): Promise<void> {
    this.updateStatus(vscode.window.activeTextEditor, true);
    const exclude = new Set(cfg().get<string[]>('index.excludeFolders', ['node_modules', '.git', 'out', 'SDK_C']));
    const sdkRoot = getSdkRoot();

    const roots: string[] = [];
    this.sdkDirs = [];
    if (sdkRoot) {
      for (const sub of cfg().get<string[]>('sdkIncludeSubdirs', ['CInclude'])) {
        const d = path.join(sdkRoot, sub);
        if (fs.existsSync(d)) { roots.push(d); this.sdkDirs.push(d); }
      }
    }
    for (const p of cfg().get<string[]>('includePaths', [])) {
      roots.push(this.substituteWs(p));
    }
    if (cfg().get<boolean>('index.workspace', true)) {
      for (const f of vscode.workspace.workspaceFolders ?? []) { roots.push(f.uri.fsPath); }
    }

    const files = new Set<string>();
    for (const r of roots) { await walk(r, exclude, files); }

    this.index.clear();
    this.followed.clear();
    const list = [...files];
    for (let i = 0; i < list.length; i += 40) {
      await Promise.all(list.slice(i, i + 40).map(f => this.indexFile(f)));
    }
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.languageId === 'goc' && doc.uri.scheme === 'file') { this.indexText(doc.uri.fsPath, doc.getText()); }
    }
    this.updateStatus(vscode.window.activeTextEditor);
  }

  async indexFile(file: string): Promise<void> {
    try {
      const text = await fs.promises.readFile(file, 'utf8');
      this.indexText(file, text);
    } catch {
      this.index.removeFile(file);
    }
  }

  indexText(file: string, text: string) {
    this.index.setFile(file, parseSymbols(text, file));
    this.followed.delete(file);
  }

  /** Indiziert (transitiv) alle Dateien, die das Dokument per #include/@include einbindet und die noch nicht bekannt sind. */
  private substituteWs(p: string): string {
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return ws ? p.split('${workspaceFolder}').join(ws) : p;
  }

  async ensureIncludes(startFile: string, startText: string): Promise<void> {
    const visited = new Set<string>([startFile]);
    const excluded = new Set(cfg().get<string[]>('index.excludeFolders', ['node_modules', '.git', 'out', 'SDK_C']));
    const explicit = cfg().get<string[]>('includePaths', []).map(p => this.substituteWs(p));
    // Nur Includes aus dem Projekt (Workspace, Elternverzeichnisse bis LOCAL_ROOT/ROOT_DIR, includePaths) und aus dem SDK-Include-Verzeichnis (CInclude).
    const isAllowed = (file: string, from: string): boolean => {
      const roots = [
        ...this.sdkDirs, ...explicit,
        ...(vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath),
        ...getProjectDirs(vscode.Uri.file(from))
      ];
      for (const r of roots) {
        const rel = path.relative(path.resolve(r), path.resolve(file));
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          return !path.dirname(rel).split(path.sep).some(seg => excluded.has(seg));
        }
      }
      return false;
    };
    const visit = async (file: string, text: string, depth: number): Promise<void> => {
      if (depth > MAX_INCLUDE_DEPTH) { return; }
      const dirs = getIncludeSearchDirs(vscode.Uri.file(file));
      for (const d of findIncludeDirectives(text)) {
        const resolved = resolveIncludePath(path.dirname(file), d.rawPath, d.quoted, dirs);
        if (!resolved || visited.has(resolved) || !isAllowed(resolved, file)) { continue; }
        visited.add(resolved);
        if (!this.index.hasFile(resolved)) { await this.indexFile(resolved); }
        if (this.followed.has(resolved)) { continue; }
        this.followed.add(resolved);
        try {
          await visit(resolved, await fs.promises.readFile(resolved, 'utf8'), depth + 1);
        } catch { /* Datei nicht lesbar: ignorieren */ }
      }
    };
    await visit(startFile, startText, 0);
  }
}

// ---------------------------------------------------------------------------

function itemKind(k: SymbolKind): vscode.CompletionItemKind {
  switch (k) {
    case 'class': case 'classdecl': return vscode.CompletionItemKind.Class;
    case 'message': case 'prototype': return vscode.CompletionItemKind.Method;
    case 'vardata': return vscode.CompletionItemKind.Property;
    case 'instance': return vscode.CompletionItemKind.Field;
    case 'object': return vscode.CompletionItemKind.Variable;
    case 'struct': return vscode.CompletionItemKind.Struct;
    case 'enum': case 'flags': return vscode.CompletionItemKind.Enum;
    case 'type': return vscode.CompletionItemKind.TypeParameter;
    case 'constant': return vscode.CompletionItemKind.Constant;
    case 'macro': case 'function': return vscode.CompletionItemKind.Function;
  }
}

function describe(s: GocSymbol, index: SymbolIndex): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  if (s.detail) { md.appendCodeblock(s.detail, 'goc'); }
  if (s.kind === 'class') { md.appendMarkdown(`Inheritance: ${index.classChain(s.name).join(' → ')}\n\n`); }
  if (s.container && s.kind !== 'constant') { md.appendMarkdown(`Class: \`${s.container}\`\n\n`); }
  if (s.kind === 'constant' && s.container) { md.appendMarkdown(`From: \`${s.container}\`\n\n`); }
  md.appendMarkdown(`*${path.basename(s.file)}:${s.line + 1}*`);
  return md;
}

function makeItem(s: GocSymbol, index: SymbolIndex, range: vscode.Range, order: string, withArgs: boolean, nextIsParen: boolean): vscode.CompletionItem {
  const item = new vscode.CompletionItem(s.name, itemKind(s.kind));
  item.range = range;
  item.detail = s.detail ?? s.kind;
  item.documentation = describe(s, index);
  item.sortText = order + s.name;
  if (withArgs && !nextIsParen && s.params && s.params.length > 0 && (s.kind === 'message' || s.kind === 'function' || s.kind === 'macro')) {
    const snip = new vscode.SnippetString().appendText(s.name + '(');
    s.params.forEach((p, i) => {
      if (i > 0) { snip.appendText(', '); }
      snip.appendPlaceholder(p);
    });
    snip.appendText(')');
    item.insertText = snip;
  } else if (withArgs && !nextIsParen && (s.kind === 'message') && (!s.params || s.params.length === 0)) {
    item.insertText = s.name + '()';
  }
  return item;
}

function dedupe(list: GocSymbol[]): GocSymbol[] {
  const seen = new Set<string>();
  return list.filter(s => {
    const key = s.kind + '|' + s.name;
    if (seen.has(key)) { return false; }
    seen.add(key);
    return true;
  });
}

export function registerCompletion(context: vscode.ExtensionContext, getKeywords: () => Map<string, KeywordLike>) {
  const mgr = new IndexManager();
  context.subscriptions.push({ dispose: () => mgr.dispose() });

  void mgr.rebuild();

  context.subscriptions.push(
    vscode.commands.registerCommand('geos-goc.rebuildIndex', () => mgr.rebuild()),
    vscode.window.onDidChangeActiveTextEditor(e => mgr.updateStatus(e)),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('geos-goc')) { void mgr.rebuild(); }
    })
  );
  mgr.updateStatus(vscode.window.activeTextEditor);

  // --- Index aktuell halten ------------------------------------------------
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const reindexDoc = (doc: vscode.TextDocument) => {
    if (doc.languageId !== 'goc' || doc.uri.scheme !== 'file') { return; }
    const key = doc.uri.fsPath;
    const t = timers.get(key);
    if (t) { clearTimeout(t); }
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      mgr.indexText(key, doc.getText());
      mgr.updateStatus(vscode.window.activeTextEditor);
    }, 300));
  };
  const isOpen = (file: string) => vscode.workspace.textDocuments.some(d => d.uri.fsPath === file && d.isDirty);

  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{goh,GOH,h,H,goc,GOC}');
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(u => { if (!isOpen(u.fsPath)) { void mgr.indexFile(u.fsPath); } }),
    watcher.onDidCreate(u => void mgr.indexFile(u.fsPath)),
    watcher.onDidDelete(u => mgr.index.removeFile(u.fsPath)),
    vscode.workspace.onDidChangeTextDocument(e => reindexDoc(e.document)),
    vscode.workspace.onDidOpenTextDocument(reindexDoc)
  );

  // --- Vervollständigung ---------------------------------------------------
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider('goc', {
      async provideCompletionItems(doc, pos) {
        const ctx = detectContext(doc.getText(), doc.offsetAt(pos));
        if (!ctx) { return undefined; }
        await mgr.whenReady();
        if (doc.uri.scheme === 'file') {
          // Aktuellen (ggf. ungespeicherten) Stand sofort indizieren, damit eben getippte Objekte/Klassen bekannt sind.
          mgr.indexText(doc.uri.fsPath, doc.getText());
          await mgr.ensureIncludes(doc.uri.fsPath, doc.getText());
        }
        const index = mgr.index;
        const range = new vscode.Range(pos.translate(0, -ctx.prefix.length), pos);
        const lineRest = doc.lineAt(pos.line).text.slice(pos.character);
        const nextIsParen = /^\s*\(/.test(lineRest);
        const items: vscode.CompletionItem[] = [];

        const classItems = () => dedupe(index.all(['class', 'classdecl'])).map(s => makeItem(s, index, range, '0', false, true));
        const messageItems = (list: GocSymbol[], withArgs: boolean) =>
          dedupe(list).map(s => makeItem(s, index, range, '0', withArgs, nextIsParen));

        switch (ctx.kind) {
          case 'class':
            items.push(...classItems());
            break;
          case 'method-message':
            if (!ctx.first && !index.hasClass(ctx.className)) {
              items.push(...classItems());
            } else {
              items.push(...messageItems(index.membersOf(ctx.className, 'message'), false));
            }
            break;
          case 'send-message': {
            const cls = index.objectClass(ctx.target) ?? (index.hasClass(ctx.target) ? ctx.target : undefined);
            const list = cls ? index.membersOf(cls, 'message') : index.all(['message']);
            items.push(...messageItems(list, true));
            break;
          }
          case 'object-body': {
            const fields = dedupe([
              ...index.membersOf(ctx.className, 'instance'),
              ...index.membersOf(ctx.className, 'vardata')
            ]);
            for (const s of fields) {
              const item = makeItem(s, index, range, s.kind === 'instance' ? '0' : '1', false, true);
              const hasValue = s.kind === 'instance' || !/^@vardata(Alias)?\s*(\([^)]*\)\s*)?void\b/.test(s.detail ?? '');
              item.insertText = hasValue
                ? new vscode.SnippetString().appendText(s.name + ' = ').appendPlaceholder('value').appendText(';')
                : s.name + ';';
              items.push(item);
            }
            break;
          }
          case 'directive':
            for (const [kw, info] of getKeywords()) {
              if (!kw.startsWith('@')) { continue; }
              const item = new vscode.CompletionItem(kw, vscode.CompletionItemKind.Keyword);
              item.range = range;
              item.detail = info.syntax;
              item.documentation = new vscode.MarkdownString(info.description);
              items.push(item);
            }
            break;
          case 'general': {
            const p = ctx.prefix.toLowerCase();
            const matches = dedupe(index.all().filter(s => s.name.toLowerCase().startsWith(p)))
              .slice(0, MAX_GENERAL_ITEMS);
            items.push(...matches.map(s => makeItem(s, index, range, '2', true, nextIsParen)));
            return new vscode.CompletionList(items, true);
          }
        }
        return new vscode.CompletionList(items, false);
      }
    }, '@', ':', ',', ' ')
  );

  // --- Go to Definition und Hover für SDK-Symbole --------------------------
  const IDENT = /[A-Za-z_]\w*/;
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider('goc', {
      async provideDefinition(doc, pos) {
        if (findIncludeAt(doc, pos)) { return undefined; } // Include-Pfade behandelt die Include-Navigation
        const range = doc.getWordRangeAtPosition(pos, IDENT);
        if (!range) { return undefined; }
        await mgr.whenReady();
        if (doc.uri.scheme === 'file') { await mgr.ensureIncludes(doc.uri.fsPath, doc.getText()); }
        let hits = mgr.index.lookup(doc.getText(range));
        const real = hits.filter(h => h.kind !== 'classdecl');
        if (real.length > 0) { hits = real; }
        const seen = new Set<string>();
        return hits
          .filter(h => { const k = h.file + ':' + h.line; if (seen.has(k)) { return false; } seen.add(k); return true; })
          .map(h => new vscode.Location(vscode.Uri.file(h.file), new vscode.Position(h.line, 0)));
      }
    }),
    vscode.languages.registerHoverProvider('goc', {
      provideHover(doc, pos) {
        if (findIncludeAt(doc, pos)) { return undefined; }
        const range = doc.getWordRangeAtPosition(pos, IDENT);
        if (!range) { return undefined; }
        const hits = mgr.index.lookup(doc.getText(range));
        if (hits.length === 0) { return undefined; }
        const best = hits.find(h => h.kind !== 'classdecl') ?? hits[0];
        return new vscode.Hover(describe(best, mgr.index), range);
      }
    })
  );
}
