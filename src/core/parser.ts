/**
 * Reiner Symbol-Parser für Goc/C-Header (.goh/.h/.goc). Kein vscode-Bezug.
 * Regex-basiert: liest @class, @classdecl, @message, @alias, @importMessage,
 * @prototype, @vardata, @vardataAlias, @instance, @object sowie typedefs,
 * #define und extern-Funktionsdeklarationen.
 */

export type SymbolKind =
  | 'class' | 'classdecl' | 'message' | 'prototype' | 'vardata' | 'instance'
  | 'object' | 'type' | 'enum' | 'struct' | 'flags' | 'constant' | 'macro' | 'function';

export interface GocSymbol {
  kind: SymbolKind;
  name: string;
  file: string;
  /** 0-basierte Zeile der Definition. */
  line: number;
  /** Klasse, in deren @class…@endc-Block das Symbol steht (Nachrichten, vardata, instance). */
  container?: string;
  /** Superklasse (nur class). */
  superClass?: string;
  /** Signatur bzw. Typ als einzeiliger Text. */
  detail?: string;
  /** Parameternamen (message/function/prototype). */
  params?: string[];
  /** Mitglieder (enum-Konstanten, struct-Felder). */
  members?: string[];
  /** Zugehörige Klasse (nur object). */
  objectClass?: string;
}

/** Ersetzt Kommentare durch Leerzeichen (Zeilenumbrüche und Offsets bleiben erhalten). */
export function stripComments(text: string): string {
  const out = text.split('');
  const len = text.length;
  let i = 0;
  while (i < len) {
    const c = text[i];
    const n = text[i + 1];
    if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      for (let k = i; k < stop; k++) {
        if (out[k] !== '\n') { out[k] = ' '; }
      }
      i = stop;
    } else if (c === '/' && n === '/') {
      let k = i;
      while (k < len && text[k] !== '\n') { out[k] = ' '; k++; }
      i = k;
    } else if (c === '"' || c === '\'') {
      // Literale überspringen (Kommentarzeichen darin zählen nicht).
      let k = i + 1;
      while (k < len && text[k] !== c && text[k] !== '\n') {
        if (text[k] === '\\') { k++; }
        k++;
      }
      i = k + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Teilt an Kommas auf oberster Ebene (Klammern/Klammerpaare werden respektiert). */
export function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') { depth++; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; }
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else { cur += ch; }
  }
  if (cur.trim()) { parts.push(cur); }
  return parts.map(p => p.trim()).filter(Boolean);
}

/** Extrahiert Parameternamen aus einer Parameterliste wie "VisUpdateMode updateMode = dl, word x = cx". */
export function paramNames(paramList: string): string[] {
  const names: string[] = [];
  for (let p of splitTopLevel(paramList)) {
    p = p.replace(/@stack\b/g, '').replace(/=.*$/s, '').replace(/\[[^\]]*\]/g, '').trim();
    if (!p || p === 'void' || p === '...') { continue; }
    const m = /([A-Za-z_]\w*)\s*$/.exec(p);
    if (m && m[1] !== p) { names.push(m[1]); }
  }
  return names;
}

/** Liest "Name(...)" aus einem Deklarationskörper; liefert Name, Parameterliste und Rest hinter ")". */
function parseCallable(body: string): { name: string; params: string; rest: string; head: string } | undefined {
  const m = /([A-Za-z_]\w*)\s*\(/.exec(body.replace(/^\s*\([^)]*\)/, ''));
  if (!m) { return undefined; }
  const cleaned = body.replace(/^\s*\([^)]*\)/, '');
  const open = m.index + m[0].length - 1;
  let depth = 0;
  let close = -1;
  for (let i = open; i < cleaned.length; i++) {
    if (cleaned[i] === '(') { depth++; }
    else if (cleaned[i] === ')') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close === -1) { return undefined; }
  return {
    name: m[1],
    params: cleaned.slice(open + 1, close),
    rest: cleaned.slice(close + 1),
    head: cleaned.slice(0, m.index)
  };
}

export function parseSymbols(rawText: string, file: string): GocSymbol[] {
  // Zeilenfortsetzungen ("\\" am Zeilenende) durch Leerzeichen ersetzen; Offsets und Zeilen bleiben gleich.
  const text = stripComments(rawText).replace(/\\(?=\r?\n)/g, ' ');
  const syms: GocSymbol[] = [];

  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') { lineStarts.push(i + 1); }
  }
  const lineOf = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) { lo = mid; } else { hi = mid - 1; }
    }
    return lo;
  };

  // --- Klassen und ihre Gültigkeitsbereiche ---------------------------------
  interface Scope { name: string; start: number; end: number }
  const scopes: Scope[] = [];
  const classRe = /@class\s+([A-Za-z_]\w*)\s*(?:,\s*([A-Za-z_]\w*))?\s*(?:,\s*(?:master|variant)\b\s*)*;/g;
  let m: RegExpExecArray | null;
  while ((m = classRe.exec(text))) {
    const endc = text.indexOf('@endc', classRe.lastIndex);
    scopes.push({ name: m[1], start: m.index, end: endc === -1 ? text.length : endc });
    // "@class MetaClass, meta;" – "meta" markiert die Wurzelklasse, ist aber keine Superklasse.
    const superClass = m[2] === 'meta' ? undefined : m[2];
    syms.push({
      kind: 'class', name: m[1], file, line: lineOf(m.index), superClass,
      detail: collapse(m[0]).replace(/;$/, '')
    });
  }
  const containerAt = (offset: number): string | undefined =>
    scopes.find(s => offset >= s.start && offset < s.end)?.name;

  const classdeclRe = /@classdecl\s+([A-Za-z_]\w*)/g;
  while ((m = classdeclRe.exec(text))) {
    syms.push({ kind: 'classdecl', name: m[1], file, line: lineOf(m.index), detail: collapse(m[0]) });
  }

  // --- Nachrichten ----------------------------------------------------------
  const addCallable = (kind: 'message' | 'prototype', body: string, offset: number, container: string | undefined, label: string) => {
    const c = parseCallable(body);
    if (!c) { return; }
    const sig = collapse(`${label} ${body}`).replace(/;$/, '');
    syms.push({
      kind, name: c.name, file, line: lineOf(offset), container,
      detail: sig, params: paramNames(c.params)
    });
  };

  const msgRe = /@(?:(message|prototype)\s+|(alias)\s*(?=\())([^;]+);/g;
  while ((m = msgRe.exec(text))) {
    const word = m[1] ?? m[2];
    const kind = word === 'prototype' ? 'prototype' : 'message';
    addCallable(kind, m[3], m.index, containerAt(m.index), '@' + word);
  }

  const importRe = /@importMessage\s+([A-Za-z_]\w*)\s*,\s*([^;]+);/g;
  while ((m = importRe.exec(text))) {
    const body = m[2];
    const alias = /^\s*\(\s*([A-Za-z_]\w*)\s*\)\s*([A-Za-z_]\w*)\s*$/.exec(body);
    if (alias) {
      syms.push({
        kind: 'message', name: alias[2], file, line: lineOf(m.index), container: 'MetaClass',
        detail: `@importMessage ${m[1]}, (${alias[1]})${alias[2]}`
      });
    } else {
      addCallable('message', body, m.index, 'MetaClass', `@importMessage ${m[1]},`);
    }
  }

  // --- vardata / instance ---------------------------------------------------
  const vardataRe = /@vardata\s+([^;]*?)\s*\b([A-Za-z_]\w*)\s*;/g;
  while ((m = vardataRe.exec(text))) {
    syms.push({
      kind: 'vardata', name: m[2], file, line: lineOf(m.index), container: containerAt(m.index),
      detail: `@vardata ${collapse(m[1]) || 'void'} ${m[2]}`
    });
  }
  const vardataAliasRe = /@vardataAlias\s*\(\s*([A-Za-z_]\w*)\s*\)\s*([^;]*?)\s*\b([A-Za-z_]\w*)\s*;/g;
  while ((m = vardataAliasRe.exec(text))) {
    syms.push({
      kind: 'vardata', name: m[3], file, line: lineOf(m.index), container: containerAt(m.index),
      detail: `@vardataAlias (${m[1]}) ${collapse(m[2])} ${m[3]}`
    });
  }
  const instRe = /@instance\s+([^;=]+?)\s*(?:=\s*([^;]+?))?\s*;/g;
  while ((m = instRe.exec(text))) {
    const decl = m[1].replace(/\[[^\]]*\]/g, '');
    const nm = /([A-Za-z_]\w*)\s*$/.exec(decl);
    if (!nm) { continue; }
    const type = collapse(decl.slice(0, decl.length - nm[1].length));
    syms.push({
      kind: 'instance', name: nm[1], file, line: lineOf(m.index), container: containerAt(m.index),
      detail: `@instance ${collapse(m[1])}${m[2] ? ' = ' + collapse(m[2]) : ''}`.trim(),
      members: type ? [type] : undefined
    });
  }

  // --- Objekte (eigene .goc-Dateien) ---------------------------------------
  const objRe = /@object\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*[^={;]*=\s*\{/g;
  while ((m = objRe.exec(text))) {
    syms.push({ kind: 'object', name: m[2], file, line: lineOf(m.index), objectClass: m[1], detail: `@object ${m[1]} ${m[2]}` });
  }

  // --- typedefs -------------------------------------------------------------
  const blockTypedefRe = /typedef\s+(struct|enum|union)\b\s*(?:[A-Za-z_]\w*\s*)?\{([^{}]*)\}\s*([A-Za-z_]\w*)\s*;/g;
  while ((m = blockTypedefRe.exec(text))) {
    const body = m[2].split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
    let members: string[] = [];
    if (m[1] === 'enum') {
      members = splitTopLevel(body).map(p => /^\s*([A-Za-z_]\w*)/.exec(p)?.[1] ?? '').filter(Boolean);
    } else {
      members = body.split(';').map(p => /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*$/.exec(p.trim())?.[1] ?? '').filter(Boolean);
    }
    syms.push({
      kind: m[1] === 'enum' ? 'enum' : 'struct', name: m[3], file, line: lineOf(m.index),
      detail: `typedef ${m[1]} ${m[3]}`, members
    });
    if (m[1] === 'enum') {
      for (const c of members) {
        syms.push({ kind: 'constant', name: c, file, line: lineOf(m.index), container: m[3], detail: `${m[3]} constant` });
      }
    }
  }
  const fnTypedefRe = /typedef\s+[^;{}]*?\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*;/g;
  while ((m = fnTypedefRe.exec(text))) {
    syms.push({ kind: 'type', name: m[1], file, line: lineOf(m.index), detail: collapse(m[0]) });
  }
  const typedefRe = /typedef\s+([^;{}()]*?)\b([A-Za-z_]\w*)\s*;/g;
  while ((m = typedefRe.exec(text))) {
    const base = collapse(m[1]);
    const kind: SymbolKind = /^(Byte|Word|DWord)Flags$/.test(base) ? 'flags' : /^(Byte|Word)Enum$/.test(base) ? 'enum' : 'type';
    syms.push({ kind, name: m[2], file, line: lineOf(m.index), detail: `typedef ${base} ${m[2]}` });
  }

  // --- #define / @define ----------------------------------------------------
  const defineRe = /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(\([^)\n]*\))?[ \t]*([^\n]*)/gm;
  while ((m = defineRe.exec(text))) {
    if (m[1].startsWith('__')) { continue; }
    syms.push({
      kind: m[2] ? 'macro' : 'constant', name: m[1], file, line: lineOf(m.index),
      detail: collapse(`#define ${m[1]}${m[2] ?? ''} ${m[3]}`),
      params: m[2] ? splitTopLevel(m[2].slice(1, -1)).map(x => x.trim()).filter(Boolean) : undefined
    });
  }
  const gdefRe = /@define\s+([A-Za-z_]\w*)/g;
  while ((m = gdefRe.exec(text))) {
    syms.push({ kind: 'macro', name: m[1], file, line: lineOf(m.index), detail: `@define ${m[1]}` });
  }

  // --- extern-Funktionen ----------------------------------------------------
  const fnRe = /\bextern\s+([^;{}()]*?)\b([A-Za-z_]\w*)\s*\(([^;{}]*?)\)\s*;/g;
  while ((m = fnRe.exec(text))) {
    const ret = collapse(m[1].replace(/\b_(pascal|cdecl|far|near)\b/g, ''));
    syms.push({
      kind: 'function', name: m[2], file, line: lineOf(m.index),
      detail: collapse(`${ret} ${m[2]}(${m[3]})`), params: paramNames(m[3])
    });
  }

  return syms;
}
