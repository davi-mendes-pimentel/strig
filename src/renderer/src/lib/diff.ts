// O que a aba Código mostra, calculado a partir da PR, do recorte escolhido e da análise. Sem DOM e sem estado.
import { buildTree, changedRange, flattenTree, groupByDomain, groupByGoal, hideBlank, linesAt, markMoves, pairLines, parsePatch, shiftLine, type TreeNode } from '../../../shared/patch.ts';
import { symbolOf } from '../../../shared/symbols.ts';
import type { Commit, Draft, Finding, Goal, Hunk, Line, Patched, Pr, PrFile, PrState, Review, SeenBlock, Side, Todo } from '../../../shared/types.ts';
import { languageOf } from './highlight.ts';
import { tr } from '../../../shared/i18n.ts';

export type Order = 'folder' | 'domain' | 'goal';
export type DiffView = 'unified' | 'split' | 'smart';
// No inteligente, só vai lado a lado o arquivo com linhas tiradas e postas: se só entrou ou só saiu código (arquivo novo e removido inclusos), metade da tela ficaria vazia.
export const isSplit = (view: DiffView, { additions, deletions }: Pick<PrFile, 'additions' | 'deletions'>) => (view === 'smart' ? additions > 0 && deletions > 0 : view === 'split');
export type Section = 'code' | 'tests'; // a mesma tela serve às duas abas
// Só o que mudou desde um commit (`since`), ou num commit (`commit`).
export interface Range { since?: string; commit?: string; files: PrFile[]; commits: Commit[]; approximate?: boolean; forward?: (Patched & { hunks: Hunk[] })[] }
export interface DiffFile extends PrFile {
  key: string;
  hunks: Hunk[];
  onlyBlank: boolean;
  language: string | null;
  only: Set<number> | null; // agrupado por problema: os blocos deste grupo, ou null se é o arquivo todo
  goal?: number | null;
  part: string | null; // uma parte do arquivo é marcada como vista separadamente
}
export interface Diff { files: DiffFile[]; prHunks: Record<string, Hunk[]>; range: Range | null }
export interface Anchor { side: Side; line: number }
export interface Mark { type: 'add' | 'del' | 'note'; start: number; end: number } // palavra que mudou na linha, ou trecho com nota

const GENERATED = 'arquivo gerado';
const BIG = 800; // linhas alteradas a partir das quais o diff começa fechado

export function buildDiff(pr: Pr, range: Range | null, goals: Goal[] | null, blank: boolean): Diff {
  const base = (range?.files ?? pr.files).map((f) => {
    const hunks = parsePatch(f.patch);
    const visible = blank ? hideBlank(f.path, hunks) : hunks;
    return { ...f, hunks: visible, onlyBlank: hunks.length > 0 && !visible.length, language: languageOf(f.path) };
  });
  markMoves(base.filter((f) => f.omitted !== GENERATED));
  const files: DiffFile[] = goals
    ? groupByGoal(base, goals).flatMap((g) => g.files.map(({ file, only }) => ({ ...file, key: `${file.path}#${g.goal}`, only, goal: g.goal, part: only && `goal:${g.goal === null ? '' : goals[g.goal].id}` })))
    : base.map((f) => ({ ...f, key: f.path, only: null, part: range?.commit ? `commit:${range.commit}` : null }));
  // é no diff completo da PR que o servidor aceita comentários
  return { files, range, prHunks: Object.fromEntries(pr.files.map((f) => [f.path, parsePatch(f.patch)])) };
}

// Os trechos de cada problema usam a numeração da versão atual; num commit antigo ela não vale.
export function orderOf(want: Order, review: Review | null, range: Range | null): Order {
  if (want === 'goal') return review?.goals?.length && !range?.commit ? 'goal' : 'folder';
  return want === 'domain' && review ? 'domain' : 'folder';
}

const partKey = (f: DiffFile) => `${f.path}#${f.part}`;
export const isViewed = (f: DiffFile, viewed: PrState['viewed']) => viewed[f.path] === f.hash || (!!f.part && viewed[partKey(f)] === f.hash);
export const startsOpen = (f: DiffFile, viewed: PrState['viewed']) => !isViewed(f, viewed) && f.omitted !== GENERATED && f.additions + f.deletions <= BIG;
export function withViewed(diff: Diff, file: DiffFile, on: boolean, old: PrState['viewed']) {
  const marks = { ...old };
  const parts = diff.files.filter((f) => f.path === file.path);
  if (!file.part) {
    for (const k of Object.keys(marks)) if (k === file.path || k.startsWith(`${file.path}#`)) delete marks[k];
    if (on) marks[file.path] = file.hash;
  } else if (on) {
    marks[partKey(file)] = file.hash;
    if (!diff.range?.commit && parts.every((p) => isViewed(p, marks))) marks[file.path] = file.hash; // todas as partes vistas: o arquivo também
  } else {
    if (marks[file.path] === file.hash) for (const p of parts) marks[partKey(p)] = file.hash;
    delete marks[file.path];
    delete marks[partKey(file)];
  }
  return marks;
}

// ---------- Blocos vistos ----------
export interface Picked { key: string; old: number[]; new: number[] } // linhas escolhidas num arquivo do diff
const SIGN = { add: '+', del: '-', ctx: ' ' };
const signed = (l: Line) => SIGN[l.type] + l.text;
// As linhas em que o bloco está hoje: no mesmo lugar ou, se ele se moveu, onde aparece uma única vez. Na dúvida, não está visto.
function locate(hunks: Hunk[], { line, patch }: SeenBlock): Line[] | null {
  const want = patch.split('\n'), found: Line[][] = [];
  for (const { lines } of hunks) for (let i = 0; i + want.length <= lines.length; i++) if (want.every((t, j) => signed(lines[i + j]) === t)) found.push(lines.slice(i, i + want.length));
  return found.find(([l]) => (l.new ?? l.old) === line) ?? (found.length === 1 ? found[0] : null);
}
function blocksOf(path: string, hunks: Hunk[], take: (l: Line) => boolean): SeenBlock[] {
  const blocks: SeenBlock[] = [];
  for (const { lines } of hunks) for (let i = 0; i < lines.length; i++) {
    const from = i;
    while (i < lines.length && take(lines[i])) i++;
    if (i > from) blocks.push({ path, line: (lines[from].new ?? lines[from].old)!, patch: lines.slice(from, i).map(signed).join('\n') });
  }
  return blocks;
}
// Pelos números, e não pelas linhas em si: com "Ocultar espaços", uma linha mostrada vale por duas do patch.
export type SeenLines = { old: Set<number>; new: Set<number> };
const has = (s: SeenLines, l: Line) => (l.type === 'add' || l.old === undefined || s.old.has(l.old)) && (l.type === 'del' || l.new === undefined || s.new.has(l.new));
export function seenLines(diff: Diff, path: string, blocks: SeenBlock[] = []): SeenLines {
  const lines = blocks.filter((b) => b.path === path).flatMap((b) => locate(diff.prHunks[path] ?? [], b) ?? []);
  return { old: new Set(lines.flatMap((l) => l.old ?? [])), new: new Set(lines.flatMap((l) => l.new ?? [])) };
}
export const isSeenRow = (s: SeenLines, row: LineRow) => row.hunk !== null && row.cells.every((l) => !l || has(s, l));
export function withSeen(diff: Diff, path: string, { old, new: now }: Omit<Picked, 'key'>, on: boolean, blocks: SeenBlock[] = []): SeenBlock[] {
  const hunks = diff.prHunks[path] ?? [], picked: SeenLines = { old: new Set(old), new: new Set(now) }, seen = seenLines(diff, path, blocks);
  // blocos vizinhos ficam separados: se um mudar, o outro continua visto
  if (on) return [...blocks, ...blocksOf(path, hunks, (l) => has(picked, l) && !has(seen, l))];
  return blocks.flatMap((b) => {
    const lines = b.path === path ? locate(hunks, b) : null;
    return lines?.some((l) => has(picked, l)) ? blocksOf(path, hunks, (l) => lines.includes(l) && !has(picked, l)) : [b];
  });
}
// Das linhas alteradas que este arquivo (ou parte dele) mostra, quantas já foram vistas.
export const ownLines = (f: DiffFile) => f.hunks.flatMap((h, i) => (!f.only || f.only.has(i) ? h.lines : []));
export function seenCount(file: DiffFile, seen: SeenLines) {
  const changed = ownLines(file).filter((l) => l.type !== 'ctx');
  return { done: changed.filter((l) => has(seen, l)).length, total: changed.length };
}

// `key` vem de análises atualizadas: o problema é o mesmo mesmo que a linha tenha mudado
export const findingKey = (f: Finding) => f.key ?? `${f.file}:${f.line}:${f.title}`;

// Agrupado por problema, um arquivo pode aparecer em partes: devolve a que mostra a linha, ou a primeira.
export function partWith(diff: Diff, path: string, line?: number | null, side: Side = 'RIGHT'): DiffFile | undefined {
  const parts = diff.files.filter((f) => f.path === path);
  const n = side === 'LEFT' ? 'old' : 'new';
  return (line && parts.find((f) => f.only && [...f.only].some((i) => f.hunks[i].lines.some((l) => l[n] === line)))) || parts[0];
}
// Problemas, conversas e rascunhos aparecem uma vez só, na parte certa.
export const belongs = (diff: Diff, file: DiffFile, line?: number | null, side?: Side) => !file.only || partWith(diff, file.path, line, side) === file;

// Um rascunho só vale se as linhas comentadas continuam iguais no diff atual.
export const isCurrent = (diff: Diff, d: Draft) => linesAt(diff.prHunks[d.path] ?? [], d.side, d.start, d.line)?.join('\n') === d.text;

// A linha em que está hoje o código de um TODO: no mesmo lugar ou, se a PR mudou, onde o mesmo texto ficou mais perto. null se não está no diff.
export function whereIs(hunks: Hunk[], { side, start, end, code }: NonNullable<Todo['code']>): number | null {
  const flat = (text: string) => text.replace(/\s+/g, ''), want = flat(code);
  const at = (from: number) => flat(linesAt(hunks, side, from, from + end - start)?.join('') ?? '').includes(want);
  if (at(start)) return start;
  const lines = hunks.flatMap((h) => h.lines.map((l) => (side === 'LEFT' ? l.old : l.new))).filter((n) => n !== undefined);
  return lines.filter(at).sort((a, b) => Math.abs(a - start) - Math.abs(b - start))[0] ?? null;
}

// Num commit antigo, a linha é levada para a versão atual da PR; null se ela não existe mais.
export function toHead({ range }: Diff, file: DiffFile, line?: number): number | null | undefined {
  if (!range?.commit || !line) return line;
  const f = range.forward?.find((x) => x.path === file.path || x.previous === file.path);
  return !f ? line : f.path !== file.path || f.status === 'removed' ? null : shiftLine(f.hunks, line);
}
export const anchorOf = (diff: Diff, file: DiffFile, line: Line) => (line.type === 'del' ? { side: 'LEFT' as const, line: line.old! } : { side: 'RIGHT' as const, line: toHead(diff, file, line.new) });
// No modo "desde", os números da esquerda não são os da PR, e parte das linhas pode estar fora do diff dela.
export const canAnchor = (diff: Diff, file: DiffFile, a: { side: Side; line?: number | null }): a is Anchor =>
  !diff.range || (a.side === 'RIGHT' && !!a.line && !!linesAt(diff.prHunks[file.path] ?? [], a.side, a.line, a.line));

// Linhas escondidas antes do bloco `i` (ou depois do último), na numeração nova.
export function gapOf(file: DiffFile, i: number, total = Infinity) {
  const prev = file.hunks[i - 1], hunk = file.hunks[i];
  const count = (type: Line['type']) => prev.lines.filter((l) => l.type === type).length;
  const from = prev ? prev.newStart + prev.lines.length - count('del') : 1;
  const offset = hunk ? hunk.oldStart - hunk.newStart : prev.oldStart - prev.newStart + count('del') - count('add');
  return { from, to: hunk ? hunk.newStart - 1 : total, offset };
}

export interface Group extends TreeNode<DiffFile> { goal?: Goal; index?: number | null }
export const goalName = (goals: Goal[], i: number | null) => (i === null ? undefined : goals[i]?.title.replaceAll('`', '')) ?? tr('Sem problema identificado');
export function groupsOf(files: DiffFile[], order: Order, review: Review | null): Group[] {
  if (order === 'domain') return groupByDomain(files, review!.domains);
  if (order !== 'goal') return [buildTree(files)];
  const goals = review!.goals!;
  return [...goals.keys(), null].map((index) => ({ index, goal: index === null ? undefined : goals[index], name: goalName(goals, index), dirs: [], files: files.filter((f) => f.goal === index) })).filter((g) => g.files.length);
}
export const orderedFiles = (groups: Group[]) => groups.flatMap((g) => flattenTree(g));

// ---------- Busca ----------
export interface Hit { file: DiffFile; side: Side; line?: number | null; type: Line['type']; text: string; at: number } // `at`: onde o texto começa na linha
export interface SymbolHit extends Hit { name: string; kind: string }
// Procura nas linhas do diff mostrado, sem diferenciar maiúsculas. `total` conta também o que passou do limite.
export function searchDiff(diff: Diff, query: string, limit = 200): { symbols: SymbolHit[]; hits: Hit[]; total: number } {
  const q = query.trim().toLowerCase(), hits: Hit[] = [], symbols = new Map<string, SymbolHit>(), seen = new Set<Line>();
  let total = 0;
  if (q.length < 2) return { symbols: [], hits, total };
  // arquivo gerado por último, para um lockfile não tomar a lista
  for (const file of [...diff.files].sort((a, b) => Number(!!a.omitted) - Number(!!b.omitted))) {
    file.hunks.forEach((h, i) => {
      if (file.only && !file.only.has(i)) return;
      for (const l of h.lines) {
        const at = l.text.toLowerCase().indexOf(q);
        if (at < 0 || seen.has(l)) continue; // um bloco de dois problemas aparece duas vezes no diff
        seen.add(l);
        total++;
        const hit: Hit = { file, ...anchorOf(diff, file, l), type: l.type, text: l.text, at };
        if (hits.length < limit) hits.push(hit);
        const symbol = symbolOf(l.text);
        if (!symbol?.name.toLowerCase().includes(q)) continue;
        // assinatura alterada aparece como removida e adicionada: vale a nova
        const key = `${file.path}:${symbol.name}`, old = symbols.get(key);
        if (!old || (old.type === 'del' && l.type !== 'del')) symbols.set(key, { ...hit, ...symbol });
      }
    });
  }
  const rank = ({ name }: SymbolHit) => (name.toLowerCase() === q ? 0 : name.toLowerCase().startsWith(q) ? 1 : 2);
  return { symbols: [...symbols.values()].sort((a, b) => rank(a) - rank(b)), hits, total };
}

// ---------- Linhas da tabela ----------
export interface LineRow {
  kind: 'line';
  key: string;
  cells: (Line | null)[]; // uma linha, ou o par esquerda e direita
  marks: (Mark | undefined)[];
  hunk: number | null; // null nas linhas de contexto reveladas: elas não fazem parte do diff
  left?: number;
  right?: number | null; // na numeração da versão atual da PR
}
export type Row = LineRow | { kind: 'gap'; key: string; i: number; hidden: number; section?: string } | { kind: 'foreign'; key: string; from: number; to: number };
interface View { split: boolean; shown?: Record<number, number>; peek?: number[]; source?: string[] }

export function rowsOf(diff: Diff, file: DiffFile, { split, shown = {}, peek = [], source }: View): Row[] {
  const { hunks } = file;
  const rows: Row[] = [];
  if (!hunks.length) return rows;
  const push = (lines: Line[], hunk: number | null, key: string) => {
    const pairs = pairLines(lines);
    const marks = new Map<Line, Mark>();
    for (const [l, r] of pairs) {
      const at = l?.type === 'del' && r?.type === 'add' && changedRange(l.text, r.text);
      if (!at) continue;
      marks.set(l!, { type: 'del', start: at[0], end: at[1] });
      marks.set(r!, { type: 'add', start: at[2], end: at[3] });
    }
    const all = split ? pairs : lines.map((l) => [l]);
    all.forEach((cells, i) => rows.push({ kind: 'line', key: `${key}:${i}`, cells, hunk, marks: cells.map((l) => l ? marks.get(l) : undefined), left: cells[0]?.old, right: toHead(diff, file, cells.at(-1)?.new) }));
  };
  const gap = (i: number) => {
    const { from, to, offset } = gapOf(file, i, source?.length);
    const whole = to - from + 1, open = Math.min(source ? (shown[i] ?? 0) : 0, whole), hidden = whole - open;
    const context = (a: number, b: number) => {
      const lines: Line[] = [];
      for (let n = a; n <= b; n++) lines.push({ type: 'ctx', text: source![n - 1] ?? '', old: n + offset, new: n });
      push(lines, null, `c${i}`);
    };
    const bar = () => hidden > 0 && rows.push({ kind: 'gap', key: `g${i}`, i, hidden, section: open ? undefined : hunks[i]?.section });
    if (i === hunks.length) {
      if (open) context(from, from + open - 1);
      bar();
    } else {
      bar();
      if (open) context(to - open + 1, to);
    }
  };
  const partial = !['added', 'removed'].includes(file.status);
  const own = (i: number) => !file.only || file.only.has(i) || peek.includes(i);
  for (let i = 0; i < hunks.length; i++) {
    if (own(i)) {
      if (partial) gap(i);
      push(hunks[i].lines, i, `h${i}`);
      continue;
    }
    const from = i;
    while (i + 1 < hunks.length && !own(i + 1)) i++;
    rows.push({ kind: 'foreign', key: `f${from}`, from, to: i });
  }
  if (partial && own(hunks.length - 1)) gap(hunks.length);
  return rows;
}
