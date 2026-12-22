const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseSymbols, stripComments, paramNames } = require('../out/core/parser');
const { SymbolIndex } = require('../out/core/index');

const read = f => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
function build() {
  const idx = new SymbolIndex();
  idx.setFile('mini.goh', parseSymbols(read('mini.goh'), 'mini.goh'));
  idx.setFile('project.goc', parseSymbols(read('project.goc'), 'project.goc'));
  return idx;
}

test('stripComments erhält Länge und Zeilen', () => {
  const src = 'a /* x\ny */ b // c\n"/* s */" d';
  const out = stripComments(src);
  assert.strictEqual(out.length, src.length);
  assert.strictEqual(out.split('\n').length, src.split('\n').length);
  assert.ok(!out.includes('x') && !out.includes(' c'));
  assert.ok(out.includes('"/* s */"'));
});

test('paramNames', () => {
  assert.deepStrictEqual(paramNames('VisUpdateMode updateMode = dl, optr o = cx:dx'), ['updateMode', 'o']);
  assert.deepStrictEqual(paramNames('@stack word a, word b'), ['a', 'b']);
  assert.deepStrictEqual(paramNames('void'), []);
});

test('Klassen und Vererbung', () => {
  const idx = build();
  assert.deepStrictEqual(idx.classChain('MiniChildClass'), ['MiniChildClass', 'MiniBaseClass', 'MetaClass']);
  assert.ok(idx.hasClass('MiniOnlyDeclared'));
  assert.deepStrictEqual(idx.classChain('MyAppClass').slice(0, 3), ['MyAppClass', 'MiniChildClass', 'MiniBaseClass']);
});

test('Nachrichten inkl. @alias, mehrzeilig und Importe', () => {
  const idx = build();
  const names = idx.membersOf('MiniChildClass', 'message').map(s => s.name);
  for (const n of ['MSG_MINI_PING', 'MSG_MINI_IS_READY', 'MSG_MINI_STACKED', 'MSG_MINI_CHILD_ONLY', 'MSG_MINI_PING_TWICE', 'MSG_MINI_IMPORTED']) {
    assert.ok(names.includes(n), n);
  }
  assert.deepStrictEqual(idx.lookup('MSG_MINI_STACKED')[0].params, ['a', 'b']);
  assert.deepStrictEqual(idx.lookup('MSG_MINI_PING')[0].params, ['value', 'target']);
  // Nachricht der Kindklasse gehört nicht zur Basisklasse
  assert.ok(!idx.membersOf('MiniBaseClass', 'message').some(s => s.name === 'MSG_MINI_CHILD_ONLY'));
});

test('vardata, vardataAlias und instance', () => {
  const idx = build();
  assert.deepStrictEqual(idx.membersOf('MiniChildClass', 'vardata').map(s => s.name).sort(),
    ['ATTR_MINI_BIG_LIMIT', 'ATTR_MINI_LIMIT', 'ATTR_MINI_NAME', 'HINT_MINI_FLAT']);
  assert.deepStrictEqual(idx.membersOf('MiniChildClass', 'instance').map(s => s.name).sort(),
    ['MBI_count', 'MBI_link', 'MCI_choice']);
  assert.deepStrictEqual(idx.membersOf('MiniBaseClass', 'instance').map(s => s.name).sort(), ['MBI_count', 'MBI_link']);
});

test('Typen, Konstanten, Makros, Funktionen, Objekte', () => {
  const idx = build();
  assert.deepStrictEqual(idx.lookup('MiniChoice').find(s => s.kind === 'enum').members, ['MC_ONE', 'MC_TWO', 'MC_THREE']);
  assert.deepStrictEqual(idx.lookup('MiniStruct')[0].members, ['MS_a', 'MS_b']);
  assert.strictEqual(idx.lookup('MiniFlags')[0].kind, 'flags');
  assert.strictEqual(idx.lookup('MINI_MAX')[0].kind, 'constant');
  assert.deepStrictEqual(idx.lookup('MINI_ADD')[0].params, ['a', 'b']);
  assert.strictEqual(idx.lookup('MC_TWO')[0].container, 'MiniChoice');
  const fn = idx.lookup('MiniDo')[0];
  assert.strictEqual(fn.kind, 'function');
  assert.deepStrictEqual(fn.params, ['s', 'n']);
  assert.strictEqual(idx.objectClass('MyApp'), 'MyAppClass');
});

test('meta-Wurzelklasse, @alias ohne Leerzeichen, Zeilenfortsetzung', () => {
  const idx = build();
  assert.strictEqual(idx.lookup('MiniRootClass')[0].superClass, undefined);
  assert.deepStrictEqual(idx.classChain('MiniRootClass'), ['MiniRootClass', 'MetaClass']);
  assert.deepStrictEqual(idx.lookup('MSG_ROOT_B')[0].params, ['v']);
  assert.deepStrictEqual(idx.lookup('MSG_ROOT_C')[0].params, ['a', 'b']);
  assert.ok(!idx.lookup('MSG_ROOT_C')[0].detail.includes('\\'));
});

test('Zeilennummern', () => {
  const idx = build();
  assert.strictEqual(idx.lookup('MiniBaseClass')[0].line, 4);
  assert.strictEqual(idx.lookup('MiniChildClass')[0].line, 17);
});

test('echtes SDK (optional, GEOS_TEST_SDK=/pfad/zu/CInclude)', { skip: !process.env.GEOS_TEST_SDK }, () => {
  const idx = new SymbolIndex();
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { walk(f); } else if (/\.(goh|h)$/i.test(e.name)) { idx.setFile(f, parseSymbols(fs.readFileSync(f, 'utf8'), f)); }
  });
  walk(process.env.GEOS_TEST_SDK);
  assert.ok(idx.hasClass('GenClass'));
  assert.deepStrictEqual(idx.classChain('GenViewClass').slice(0, 3), ['GenViewClass', 'GenClass', 'VisClass']);
  assert.ok(idx.lookup('MSG_GEN_SET_ENABLED').length > 0);
  if (idx.hasClass('MetaClass')) {
    assert.strictEqual(idx.lookup('MetaClass').find(s => s.kind === 'class').superClass, undefined);
    assert.ok(idx.lookup('MSG_META_ATTACH_PROCESS').length > 0);
  }
});
