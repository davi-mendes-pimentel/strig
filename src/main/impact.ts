// O que pode quebrar: símbolos que a PR altera ou remove e quem os usa. Sem IA.
import { isTest, parsePatch } from '../shared/patch.ts';
import { DECLARATION, declaredName, WORDS } from '../shared/symbols.ts';
import type { Hunk, Impact, PrFile, Spot, Use } from '../shared/types.ts';
import type { Inspector } from './inspect.ts';
import type { CodeSymbol, Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

const KIND: Record<number, string> = { 5: tr('classe'), 6: tr('método'), 7: tr('propriedade'), 8: tr('campo'), 9: tr('construtor'), 10: 'enum', 11: 'interface', 12: tr('função'), 13: tr('variável'), 14: tr('constante'), 23: 'struct', 26: tr('tipo') };
const CONTAINER = new Set([2, 3, 4, 5, 19, 23]); // módulo, namespace, pacote, classe, objeto (impl), struct
const PROSE = /\.(md|mdx|txt|rst|adoc|json|ya?ml|toml|lock|csv|svg|css|scss|html)$/i;
const MAX_SYMBOLS = 150;

// Sem servidor de linguagem: cada declaração vai até a próxima com recuo igual ou menor.
export function symbolsByText(text: string): CodeSymbol[] {
  const lines = text.split('\n');
  const found = lines.flatMap((l, i) => {
    const m = DECLARATION.exec(l);
    // variável com recuo quase sempre é local de uma função
    return m && !(m[1] && /^(const|let|var|type)$/.test(m[2])) ? [{ name: m[3], kind: WORDS[m[2]] ?? m[2], line: i + 1, column: l.indexOf(m[3], m[1].length + m[2].length), indent: m[1].length }] : [];
  });
  return found.map((s, i) => ({ ...s, start: s.line, end: (found.slice(i + 1).find((n) => n.indent <= s.indent)?.line ?? lines.length + 1) - 1 }));
}

// Símbolos do LSP em lista, do mais interno ao mais externo.
export const flattenSymbols = (list: Json[] | null | undefined): CodeSymbol[] => (list ?? []).filter((s) => s.selectionRange).flatMap((s) => [
  ...(CONTAINER.has(s.kind) ? flattenSymbols(s.children) : []),
  ...(KIND[s.kind] ? [{ name: s.name, kind: KIND[s.kind], line: s.selectionRange.start.line + 1, column: s.selectionRange.start.character, start: s.range.start.line + 1, end: s.range.end.line + 1 }] : []),
]);

// O servidor de TypeScript também lista o que o arquivo importa, e importar não é declarar.
export function withoutImports(list: CodeSymbol[], text: string) {
  const lineAt = (i: number) => text.slice(0, i).split('\n').length;
  const spans = [...text.matchAll(/^import\b[^'"]*['"]/gm)].map((m) => [lineAt(m.index), lineAt(m.index + m[0].length)]);
  return list.filter((s) => !spans.some(([a, b]) => a <= s.line && s.line <= b));
}

// Linhas da versão nova tocadas pelo diff; uma remoção conta na linha que ficou no lugar.
export function touchedLines(hunks: Hunk[]) {
  const touched = new Set<number>(), added = new Set<number>();
  for (const h of hunks) {
    let last = h.newStart - 1;
    for (const l of h.lines) {
      if (l.new) last = l.new;
      if (l.type === 'add') touched.add(l.new!), added.add(l.new!);
      if (l.type === 'del') touched.add(Math.max(1, last));
    }
  }
  return { touched, added };
}

// Cada linha alterada pertence ao símbolo mais interno que a contém.
export function changedSymbols(symbols: CodeSymbol[], hunks: Hunk[]) {
  const { touched, added } = touchedLines(hunks);
  const bySize = [...symbols].sort((a, b) => (a.end - a.start) - (b.end - b.start));
  const hit = new Set([...touched].map((n) => bySize.find((s) => s.start <= n && n <= s.end)).filter(Boolean));
  const gone = new Set(hunks.flatMap((h) => h.lines).filter((l) => l.type === 'del').map((l) => declaredName(l.text)));
  return symbols.filter((s) => hit.has(s)).map((s) => ({ ...s, isNew: added.has(s.start) && added.has(s.line) && !gone.has(s.name), declaration: added.has(s.line) }));
}

const pool = async <T, R>(items: T[], size: number, fn: (item: T) => Promise<R>) => {
  const out: R[] = [], queue = [...items.entries()];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next: [number, T] | undefined; (next = queue.shift()); ) out[next[0]] = await fn(next[1]);
  }));
  return out;
};

export async function impactOf(files: PrFile[], inspector: Pick<Inspector, 'symbols' | 'uses' | 'mentions'>): Promise<Impact> {
  const code = files.filter((f) => f.patch && !f.omitted && !isTest(f.path) && !PROSE.test(f.path));
  const changed: (ReturnType<typeof changedSymbols>[number] & { path: string })[] = [], removed = new Map<string, string>();
  const added = new Set<string>();
  for (const f of code) {
    const hunks = parsePatch(f.patch);
    for (const l of hunks.flatMap((h) => h.lines)) {
      const name = l.type !== 'ctx' && !/^\s/.test(l.text) && declaredName(l.text);
      if (name && l.type === 'add') added.add(name);
      if (name && l.type === 'del') removed.set(name, f.path);
    }
    if (f.status === 'removed') continue;
    changed.push(...changedSymbols(await inspector.symbols(f.path), hunks).map((s) => ({ ...s, path: f.path })));
  }
  const relevant = (list: Spot[]): Use[] => list.filter((u): u is Spot & { path: string } => !u.external && !PROSE.test(u.path!)).map(({ path, line, text, changed: inPr }) => ({ path, line, text: text.trim().slice(0, 200), changed: inPr, test: isTest(path) }));
  const symbols = await pool(changed.slice(0, MAX_SYMBOLS), 4, async (s) => {
    const refs = await inspector.uses({ path: s.path, side: 'RIGHT', line: s.line, column: s.column, word: s.name });
    return { name: s.name, kind: s.kind, path: s.path, line: s.line, isNew: s.isNew, declaration: s.declaration, confirmed: refs.confirmed, uses: relevant(refs.items).filter((u) => !(u.path === s.path && u.line >= s.start && u.line <= s.end)) };
  });
  const gone = await pool([...removed].filter(([name]) => !added.has(name)), 4, async ([name, path]) => ({ name, path, uses: relevant(await inspector.mentions(name)) }));
  return { symbols, removed: gone, total: changed.length };
}
