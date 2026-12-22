const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
// extension.ts importiert 'vscode' – für den Test durch einen leeren Proxy ersetzen.
const Module = require('module');
const orig = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? new Proxy({}, { get: () => function () {} }) : orig.call(this, request, ...rest);
};
const { computeAncestorDirs } = require('../out/extension');
Module._load = orig;

const p = (...s) => path.resolve('/', ...s);

test('Elternverzeichnisse bis einschließlich Wurzel', () => {
  assert.deepStrictEqual(computeAncestorDirs(p('w/proj/src/a/x.goc'), [p('w/proj'), p('sdk')]),
    [p('w/proj/src/a'), p('w/proj/src'), p('w/proj')]);
});
test('Erste passende Wurzel gewinnt (LOCAL_ROOT vor ROOT_DIR)', () => {
  assert.deepStrictEqual(computeAncestorDirs(p('sdk/local/app/x.goc'), [p('sdk/local'), p('sdk')]),
    [p('sdk/local/app'), p('sdk/local')]);
});
test('Datei unter ROOT_DIR, ohne LOCAL_ROOT', () => {
  assert.deepStrictEqual(computeAncestorDirs(p('sdk/CInclude/x.goh'), [p('sdk')]), [p('sdk/CInclude'), p('sdk')]);
});
test('Keine passende Wurzel: leer', () => {
  assert.deepStrictEqual(computeAncestorDirs(p('other/x.goc'), [p('w/proj')]), []);
});
test('Datei direkt in der Wurzel', () => {
  assert.deepStrictEqual(computeAncestorDirs(p('w/proj/x.goc'), [p('w/proj')]), [p('w/proj')]);
});
