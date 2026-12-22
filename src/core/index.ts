import { GocSymbol, SymbolKind } from './parser';

/** In-Memory-Index über alle bekannten Symbole, gruppiert nach Datei. */
export class SymbolIndex {
  private files = new Map<string, GocSymbol[]>();
  private dirty = true;
  private byName = new Map<string, GocSymbol[]>();
  private classes = new Map<string, GocSymbol>();

  setFile(file: string, symbols: GocSymbol[]): void {
    this.files.set(file, symbols);
    this.dirty = true;
  }

  removeFile(file: string): void {
    if (this.files.delete(file)) { this.dirty = true; }
  }

  hasFile(file: string): boolean {
    return this.files.has(file);
  }

  clear(): void {
    this.files.clear();
    this.dirty = true;
  }

  get fileCount(): number {
    return this.files.size;
  }

  get symbolCount(): number {
    this.rebuild();
    let n = 0;
    for (const list of this.byName.values()) { n += list.length; }
    return n;
  }

  private rebuild(): void {
    if (!this.dirty) { return; }
    this.byName = new Map();
    this.classes = new Map();
    for (const list of this.files.values()) {
      for (const s of list) {
        const arr = this.byName.get(s.name);
        if (arr) { arr.push(s); } else { this.byName.set(s.name, [s]); }
        if (s.kind === 'class' || s.kind === 'classdecl') {
          const prev = this.classes.get(s.name);
          // @class (mit Superklasse) hat Vorrang vor @classdecl.
          if (!prev || (s.kind === 'class' && prev.kind !== 'class')) { this.classes.set(s.name, s); }
        }
      }
    }
    this.dirty = false;
  }

  lookup(name: string): GocSymbol[] {
    this.rebuild();
    return this.byName.get(name) ?? [];
  }

  all(kinds?: SymbolKind[]): GocSymbol[] {
    this.rebuild();
    const out: GocSymbol[] = [];
    for (const list of this.byName.values()) {
      for (const s of list) {
        if (!kinds || kinds.includes(s.kind)) { out.push(s); }
      }
    }
    return out;
  }

  hasClass(name: string): boolean {
    this.rebuild();
    return this.classes.has(name);
  }

  /** Klassenname gefolgt von allen Oberklassen (MetaClass wird immer angehängt). */
  classChain(name: string): string[] {
    this.rebuild();
    const chain: string[] = [];
    let cur: string | undefined = name;
    while (cur && !chain.includes(cur)) {
      chain.push(cur);
      cur = this.classes.get(cur)?.superClass;
    }
    if (!chain.includes('MetaClass')) { chain.push('MetaClass'); }
    return chain;
  }

  /** Symbole der angegebenen Art, die zur Klasse oder einer ihrer Oberklassen gehören. */
  membersOf(className: string, kind: 'message' | 'vardata' | 'instance'): GocSymbol[] {
    const chain = this.classChain(className);
    const seen = new Set<string>();
    const out: GocSymbol[] = [];
    for (const s of this.all([kind])) {
      if (s.container === undefined || chain.includes(s.container)) {
        const key = s.name + '|' + s.kind;
        if (!seen.has(key)) { seen.add(key); out.push(s); }
      }
    }
    return out;
  }

  /** Klasse eines per @object definierten Objekts (falls bekannt). */
  objectClass(objectName: string): string | undefined {
    return this.lookup(objectName).find(s => s.kind === 'object')?.objectClass;
  }
}
