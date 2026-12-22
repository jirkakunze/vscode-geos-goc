import { stripComments } from './parser';

export type CompletionContext =
  | { kind: 'class'; prefix: string }
  | { kind: 'method-message'; first?: string; className: string; prefix: string }
  | { kind: 'send-message'; target: string; prefix: string }
  | { kind: 'object-body'; className: string; prefix: string }
  | { kind: 'directive'; prefix: string }
  | { kind: 'general'; prefix: string };

/** Findet die @object-Blöcke im (kommentarbereinigten) Text: [Klassenname, Offset von "{", Offset von "}" oder -1]. */
export function findObjectBlocks(clean: string): { className: string; name: string; open: number; close: number }[] {
  const blocks: { className: string; name: string; open: number; close: number }[] = [];
  const re = /@object\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*[^={;]*=\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let close = -1;
    for (let i = open; i < clean.length; i++) {
      const c = clean[i];
      if (c === '"' || c === '\'') {
        i++;
        while (i < clean.length && clean[i] !== c && clean[i] !== '\n') { if (clean[i] === '\\') { i++; } i++; }
      } else if (c === '{') { depth++; }
      else if (c === '}') { depth--; if (depth === 0) { close = i; break; } }
    }
    blocks.push({ className: m[1], name: m[2], open, close });
  }
  return blocks;
}

/** Bestimmt anhand der Cursorposition, was vervollständigt werden soll. Liefert undefined, wenn nichts angeboten werden soll. */
export function detectContext(text: string, offset: number): CompletionContext | undefined {
  const clean = stripComments(text);
  // Cursor in einem Kommentar? (Original hat Text, bereinigte Fassung hat Leerraum)
  if (offset > 0 && text[offset - 1] !== clean[offset - 1]) { return undefined; }

  const lineStart = clean.lastIndexOf('\n', offset - 1) + 1;
  const prefixLine = clean.slice(lineStart, offset);

  // Cursor in einem String-Literal oder in einer #include-Zeile -> nichts anbieten.
  if ((prefixLine.replace(/\\"/g, '').match(/"/g) ?? []).length % 2 === 1) { return undefined; }
  if (/^\s*(#\s*include|@include)\b/.test(prefixLine)) { return undefined; }

  let m: RegExpExecArray | null;

  if ((m = /^\s*@object\s+(\w*)$/.exec(prefixLine))) { return { kind: 'class', prefix: m[1] }; }
  if ((m = /^\s*@class\s+\w+\s*,\s*(\w*)$/.exec(prefixLine))) { return { kind: 'class', prefix: m[1] }; }
  if ((m = /^\s*@classdecl\s+\w*$/.exec(prefixLine))) { return undefined; }
  if ((m = /^\s*@method\s+(\w*)$/.exec(prefixLine))) { return { kind: 'class', prefix: m[1] }; }
  if ((m = /^\s*@method\s+(?:(\w+)\s*,\s*)?(\w+)\s*,\s*(\w*)$/.exec(prefixLine))) {
    return { kind: 'method-message', first: m[1], className: m[2], prefix: m[3] };
  }
  if ((m = /([A-Za-z_]\w*)\s*::\s*(\w*)$/.exec(prefixLine))) {
    return { kind: 'send-message', target: m[1], prefix: m[2] };
  }
  if ((m = /(@\w*)$/.exec(prefixLine))) { return { kind: 'directive', prefix: m[1] }; }

  // Innerhalb eines @object-Blocks am Anfang einer Anweisung?
  if ((m = /^\s*(\w*)$/.exec(prefixLine))) {
    const block = findObjectBlocks(clean).find(b => offset > b.open && (b.close === -1 || offset <= b.close));
    if (block) { return { kind: 'object-body', className: block.className, prefix: m[1] }; }
  }

  if ((m = /([A-Za-z_]\w{1,})$/.exec(prefixLine))) { return { kind: 'general', prefix: m[1] }; }
  return undefined;
}
