const test = require('node:test');
const assert = require('node:assert');
const { detectContext } = require('../out/core/context');

const at = (text) => {
  const i = text.indexOf('|');
  return detectContext(text.replace('|', ''), i);
};

test('@object: Klassenname', () => {
  assert.deepStrictEqual(at('@object Gen|'), { kind: 'class', prefix: 'Gen' });
  assert.deepStrictEqual(at('  @object |'), { kind: 'class', prefix: '' });
});
test('@class: Oberklasse', () => {
  assert.deepStrictEqual(at('@class MyClass, Gen|'), { kind: 'class', prefix: 'Gen' });
});
test('@classdecl: nichts anbieten', () => {
  assert.strictEqual(at('@classdecl My|'), undefined);
});
test('@method: Klasse, dann Nachricht', () => {
  assert.deepStrictEqual(at('@method Gen|'), { kind: 'class', prefix: 'Gen' });
  assert.deepStrictEqual(at('@method GenViewClass, MSG_GEN_V|'), { kind: 'method-message', first: undefined, className: 'GenViewClass', prefix: 'MSG_GEN_V' });
  assert.deepStrictEqual(at('@method MyHandler, GenViewClass, MSG|'), { kind: 'method-message', first: 'MyHandler', className: 'GenViewClass', prefix: 'MSG' });
});
test('@send/@call: Nachricht nach ::', () => {
  assert.deepStrictEqual(at('    @send MyView::MSG_GEN|'), { kind: 'send-message', target: 'MyView', prefix: 'MSG_GEN' });
  assert.deepStrictEqual(at('@call, forceQueue MyView::|'), { kind: 'send-message', target: 'MyView', prefix: '' });
});
test('Direktiven', () => {
  assert.deepStrictEqual(at('@ob|'), { kind: 'directive', prefix: '@ob' });
  assert.deepStrictEqual(at('  @|'), { kind: 'directive', prefix: '@' });
});
test('Objektrumpf: Felder am Anweisungsanfang', () => {
  const t = '@object GenViewClass MyView = {\n    GI_|\n}\n';
  assert.deepStrictEqual(at(t), { kind: 'object-body', className: 'GenViewClass', prefix: 'GI_' });
  // nach dem Objekt nicht mehr
  assert.deepStrictEqual(at('@object GenClass A = {\n}\nGI|'), { kind: 'general', prefix: 'GI' });
});
test('Objektrumpf mit geschachtelten Klammern und Kommentaren', () => {
  const t = '@object GenClass A = {\n  /* } */ GI_x = {1,2};\n  HI|\n}';
  assert.deepStrictEqual(at(t), { kind: 'object-body', className: 'GenClass', prefix: 'HI' });
});
test('Kommentare, Strings und Includes liefern nichts', () => {
  assert.strictEqual(at('/* @object Gen| */'), undefined);
  assert.strictEqual(at('// MSG_GE|'), undefined);
  assert.strictEqual(at('char *s = "MSG_GE|";'), undefined);
  assert.strictEqual(at('@include <Objects/gen|'), undefined);
  assert.strictEqual(at('#include "gen|'), undefined);
});
test('allgemein erst ab zwei Zeichen', () => {
  assert.strictEqual(at('void f() { M| }'), undefined);
  assert.deepStrictEqual(at('void f() { MSG_G| }'.replace(' }', '')), { kind: 'general', prefix: 'MSG_G' });
});
