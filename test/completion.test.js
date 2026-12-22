// Ende-zu-Ende-Test der VS-Code-Anbindung gegen eine minimale vscode-Attrappe.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const fixtures = path.join(__dirname, 'fixtures');
const providers = {};
const settings = { sdkIncludeSubdirs: ['.'], includePaths: [], 'index.workspace': false, 'index.excludeFolders': ['SDK_C'], sdkEnvVar: 'MINI_ROOT', localRootEnvVar: 'LOCAL_ROOT_X' };
process.env.MINI_ROOT = fixtures;

class Position { constructor(l, c) { this.line = l; this.character = c; } translate(dl, dc) { return new Position(this.line + dl, this.character + dc); } }
class Range { constructor(s, e) { this.start = s; this.end = e; } }
class SnippetString {
  constructor() { this.value = ''; }
  appendText(t) { this.value += t; return this; }
  appendPlaceholder(p) { this.value += '${' + p + '}'; return this; }
}
class MarkdownString { constructor() { this.value = ''; } appendCodeblock(c) { this.value += c; return this; } appendMarkdown(m) { this.value += m; return this; } }
class CompletionItem { constructor(label, kind) { this.label = label; this.kind = kind; } }
class CompletionList { constructor(items, inc) { this.items = items; this.isIncomplete = inc; } }
const vscodeStub = {
  Position, Range, SnippetString, MarkdownString, CompletionItem, CompletionList,
  Location: class { constructor(uri, pos) { this.uri = uri; this.pos = pos; } },
  Hover: class { constructor(c, r) { this.contents = c; this.range = r; } },
  Uri: { file: p => ({ fsPath: p, scheme: 'file' }) },
  StatusBarAlignment: { Left: 1 },
  CompletionItemKind: new Proxy({}, { get: (_, k) => k }),
  workspace: {
    getConfiguration: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }),
    workspaceFolders: [], textDocuments: [],
    onDidChangeConfiguration: () => ({ dispose() {} }),
    onDidChangeTextDocument: () => ({ dispose() {} }),
    onDidOpenTextDocument: () => ({ dispose() {} }),
    getWorkspaceFolder: () => undefined,
    createFileSystemWatcher: () => ({ dispose() {}, onDidChange: () => ({}), onDidCreate: () => ({}), onDidDelete: () => ({}) })
  },
  window: {
    activeTextEditor: undefined,
    createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
    onDidChangeActiveTextEditor: () => ({ dispose() {} })
  },
  commands: { registerCommand: () => ({ dispose() {} }) },
  languages: {
    registerCompletionItemProvider: (_l, p) => { providers.completion = p; return {}; },
    registerDefinitionProvider: (_l, p) => { providers.definition = p; return {}; },
    registerHoverProvider: (_l, p) => { providers.hover = p; return {}; }
  }
};
const orig = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? vscodeStub : orig.call(this, request, ...rest); };
const { registerCompletion } = require('../out/completion');
Module._load = orig;

function doc(text, file = path.join(fixtures, 'doc.goc')) {
  const lines = text.split('\n');
  return {
    languageId: 'goc', uri: { fsPath: file, scheme: 'file' },
    getText: r => r ? text.slice(r.s, r.e) : text,
    offsetAt: p => lines.slice(0, p.line).reduce((a, l) => a + l.length + 1, 0) + p.character,
    lineAt: n => ({ text: lines[n] }),
    getWordRangeAtPosition: (p, re) => {
      const line = lines[p.line]; const g = new RegExp(re.source, 'g'); let m;
      const base = lines.slice(0, p.line).reduce((a, l) => a + l.length + 1, 0);
      while ((m = g.exec(line))) { if (m.index <= p.character && p.character <= m.index + m[0].length) { return { s: base + m.index, e: base + m.index + m[0].length }; } }
    }
  };
}
const cursor = (text) => { const i = text.indexOf('|'); const t = text.replace('|', ''); const before = t.slice(0, i).split('\n'); return [t, new Position(before.length - 1, before[before.length - 1].length)]; };
const complete = async (src) => { const [t, p] = cursor(src); return providers.completion.provideCompletionItems(doc(t), p); };
const labels = r => (r ? r.items.map(i => i.label) : []);

test.before(async () => {
  registerCompletion({ subscriptions: [] }, () => new Map([['@object', { keyword: '@object', syntax: '@object ...', description: 'd' }], ['@method', { keyword: '@method', syntax: 's', description: 'd' }]]));
  await new Promise(r => setTimeout(r, 300));
});

test('@object: Klassen aus dem Index', async () => {
  const l = labels(await complete('@object Mini|'));
  assert.ok(l.includes('MiniBaseClass') && l.includes('MiniChildClass') && l.includes('MiniOnlyDeclared'));
});
test('@method Klasse, Nachricht: Nachrichten inkl. geerbter', async () => {
  const l = labels(await complete('@method MiniChildClass, MSG_MINI|'));
  assert.ok(l.includes('MSG_MINI_CHILD_ONLY') && l.includes('MSG_MINI_PING') && l.includes('MSG_MINI_IMPORTED'));
  const base = labels(await complete('@method MiniBaseClass, MSG_MINI|'));
  assert.ok(!base.includes('MSG_MINI_CHILD_ONLY'));
});
test('@send obj::: Parameter als Snippet; Objektklasse aus Projektdatei', async () => {
  const r = await complete('@include "mini.goh"\n@object MiniBaseClass Obj = {\n}\n@send Obj::MSG_MINI_PI|');
  const ping = r.items.find(i => i.label === 'MSG_MINI_PING');
  assert.ok(ping);
  assert.strictEqual(ping.insertText.value, 'MSG_MINI_PING(${value}, ${target})');
  assert.ok(!labels(r).includes('MSG_MINI_CHILD_ONLY'), 'nur Nachrichten der Objektklasse');
});
test('Objektrumpf: Felder und vardata (void ohne "= value")', async () => {
  const r = await complete('@object MiniChildClass Obj = {\n    |\n}');
  const byName = n => r.items.find(i => i.label === n);
  assert.strictEqual(byName('MBI_count').insertText.value, 'MBI_count = ${value};');
  assert.strictEqual(byName('HINT_MINI_FLAT').insertText, 'HINT_MINI_FLAT;');
  assert.strictEqual(byName('ATTR_MINI_LIMIT').insertText.value, 'ATTR_MINI_LIMIT = ${value};');
});
test('Direktiven', async () => {
  assert.ok(labels(await complete('@ob|')).includes('@object'));
});
test('allgemein: Typen, Konstanten, Funktionen', async () => {
  const l = labels(await complete('void f() { Mini|'));
  assert.ok(l.includes('MiniStruct') && l.includes('MiniDo') && l.includes('MiniChoice'));
  assert.ok(labels(await complete('x = MINI_|')).includes('MINI_MAX'));
});
test('Kommentar: keine Vorschläge', async () => {
  assert.strictEqual(await complete('/* @object Mini| */'), undefined);
});
test('Go to Definition: Klasse und Nachricht', async () => {
  const [t, p] = cursor('@method MiniChil|dClass, MSG_MINI_PING {}');
  const defs = await providers.definition.provideDefinition(doc(t), p);
  assert.strictEqual(defs.length, 1);
  assert.ok(defs[0].uri.fsPath.endsWith('mini.goh'));
  assert.strictEqual(defs[0].pos.line, 17);
});
test('Hover zeigt Signatur', () => {
  const [t, p] = cursor('MiniD|o(0, 1);');
  const h = providers.hover.provideHover(doc(t), p);
  assert.ok(h.contents.value.includes('word MiniDo(MiniStruct *s, word n)'));
});
test('SDK_C wird nicht indiziert', async () => {
  assert.ok(!labels(await complete('@object SdkC|')).includes('SdkCOnlyClass'));
});
test('Includes außerhalb von Projekt und SDK werden nicht indiziert', async () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'goc-'));
  fs.writeFileSync(path.join(tmp, 'local.goh'), '@class LocalOnlyClass, MiniBaseClass;\n@endc\n');
  const file = path.join(tmp, 'app.goc');
  const r = await providers.completion.provideCompletionItems(doc('@include "local.goh"\n@object LocalO\n', file), new Position(1, 12));
  assert.ok(!labels(r).includes('LocalOnlyClass'));
});
test('Projekt-Includes (bis LOCAL_ROOT) werden transitiv indiziert', async () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'goc-'));
  fs.mkdirSync(path.join(tmp, 'src'));
  fs.writeFileSync(path.join(tmp, 'common.goh'), '@include "deep.goh"\n');
  fs.writeFileSync(path.join(tmp, 'deep.goh'), '@class DeepClass, MiniBaseClass;\n@endc\n');
  process.env.LOCAL_ROOT_X = tmp;
  try {
    const file = path.join(tmp, 'src', 'app.goc');
    const r = await providers.completion.provideCompletionItems(doc('@include "common.goh"\n@object Dee\n', file), new Position(1, 11));
    assert.ok(labels(r).includes('DeepClass'));
  } finally { delete process.env.LOCAL_ROOT_X; }
});
test('Include-Pfade: keine Symbol-Definition/Hover (Include-Navigation ist zuständig)', async () => {
  const [t, p] = cursor('@include "mini|.goh"\n');
  assert.strictEqual(await providers.definition.provideDefinition(doc(t), p), undefined);
  assert.strictEqual(providers.hover.provideHover(doc(t), p), undefined);
});
