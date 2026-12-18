// Lógica pura do diff, sem DOM.
import type { Finding, Goal, Hunk, Level, Line, Moved, Part, PrFile, Share, Side } from './types.ts';
import { tr } from './i18n.ts';

// hunks: [{ oldStart, newStart, section, lines: [{ type: 'ctx'|'add'|'del', text, old?, new? }] }]
export function parsePatch(patch?: string): Hunk[] {
  const hunks: Hunk[] = [];
  let hunk: Hunk | undefined, o = 0, n = 0;
  for (const line of (patch ?? '').split('\n')) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?([^]*)$/.exec(line);
    if (m) {
      // com contagem zero, o git informa a linha anterior ao ponto da mudança
      o = Number(m[1]) + (m[2] === '0' ? 1 : 0);
      n = Number(m[3]) + (m[4] === '0' ? 1 : 0);
      hunks.push((hunk = { oldStart: o, newStart: n, section: m[5], lines: [] }));
    } else if (!hunk) continue;
    else if (line[0] === '+') hunk.lines.push({ type: 'add', text: line.slice(1), new: n++ });
    else if (line[0] === '-') hunk.lines.push({ type: 'del', text: line.slice(1), old: o++ });
    else if (line[0] === '\\') hunk.lines.at(-1)!.noEol = true;
    else hunk.lines.push({ type: 'ctx', text: line.slice(1), old: o++, new: n++ });
  }
  return hunks;
}

// Agrupa em linhas lado a lado: [esquerda | null, direita | null]. Remoções e adições seguidas formam pares.
export function pairLines(lines: Line[]) {
  const rows: [Line | null, Line | null][] = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i].type === 'ctx') {
      rows.push([lines[i], lines[i++]]);
      continue;
    }
    const dels: Line[] = [], adds: Line[] = [];
    while (lines[i]?.type === 'del') dels.push(lines[i++]);
    while (lines[i]?.type === 'add') adds.push(lines[i++]);
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) rows.push([dels[j] ?? null, adds[j] ?? null]);
  }
  return rows;
}

// Trecho que mudou entre duas linhas: [inícioA, fimA, inícioB, fimB], ou null se elas são diferentes demais.
export function changedRange(a: string, b: string): [number, number, number, number] | null {
  const max = Math.min(a.length, b.length);
  let p = 0, s = 0;
  while (p < max && a[p] === b[p]) p++;
  while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const word = /[\p{L}\p{N}_]/u;
  while (p > 0 && word.test(a[p - 1]) && (word.test(a[p] ?? '') || word.test(b[p] ?? ''))) p--;
  while (s > 0 && word.test(a[a.length - s]) && (word.test(a[a.length - s - 1] ?? '') || word.test(b[b.length - s - 1] ?? ''))) s--;
  const common = a.slice(0, p).trim().length + a.slice(a.length - s).trim().length;
  if (common < Math.max(a.trim().length, b.trim().length) * 0.3) return null;
  return [p, a.length - s, p, b.length - s];
}

// Texto das linhas start..line de um lado, ou null se alguma não estiver no mesmo bloco do diff.
export function linesAt(hunks: Hunk[], side: Side, start: number, line: number) {
  const key = side === 'LEFT' ? 'old' : 'new';
  for (const h of hunks) {
    const found = h.lines.filter((l) => l[key]! >= start && l[key]! <= line && (side === 'RIGHT' || l.type === 'del'));
    if (found.length === line - start + 1) return found.map((l) => l.text);
  }
  return null;
}

export function suggestionBlock(lines: string[]) {
  const text = lines.join('\n');
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}suggestion\n${text}\n${fence}`;
}

// Divide um comentário em texto e sugestões: [{ text } | { suggestion }]
export function splitSuggestions(body: string) {
  const parts: ({ text: string; suggestion?: undefined } | { suggestion: string; text?: undefined })[] = [];
  let last = 0;
  for (const m of body.matchAll(/^(`{3,})suggestion\n([^]*?)\n?^\1$/gm)) {
    if (body.slice(last, m.index).trim()) parts.push({ text: body.slice(last, m.index).trim() });
    parts.push({ suggestion: m[2] });
    last = m.index + m[0].length;
  }
  if (body.slice(last).trim()) parts.push({ text: body.slice(last).trim() });
  return parts;
}

// Árvore de pastas; cadeias com um único filho viram um nó só ("src/renderer").
export interface TreeNode<F> { name: string; dirs: TreeNode<F>[]; files: F[]; attention?: Level }
interface RawNode<F> { name: string; dirs: Map<string, RawNode<F>>; files: F[] }
export function buildTree<F extends { path: string }>(files: F[]): TreeNode<F> {
  const root: RawNode<F> = { name: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { name: dir, dirs: new Map(), files: [] });
      node = node.dirs.get(dir)!;
    }
    node.files.push(f);
  }
  const compact = (node: RawNode<F>): TreeNode<F> => {
    const dirs = [...node.dirs.values()].map(compact).sort((a, b) => a.name.localeCompare(b.name));
    const files = node.files.sort((a, b) => a.path.localeCompare(b.path));
    if (node !== root && dirs.length === 1 && !files.length) return { ...dirs[0], name: `${node.name}/${dirs[0].name}` };
    return { name: node.name, dirs, files };
  };
  return compact(root);
}
export const flattenTree = <F>(node: TreeNode<F>): F[] => [...node.dirs.flatMap(flattenTree), ...node.files];

// Ordem de leitura sugerida: domínios de maior atenção primeiro; o que a análise não citou vai no fim.
export function groupByDomain<F extends { path: string }>(files: F[], domains: { name: string; attention: Level; files: string[] }[]) {
  const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const left = new Map(files.map((f) => [f.path, f]));
  const groups: TreeNode<F>[] = [...domains].sort((a, b) => (rank[a.attention] ?? 3) - (rank[b.attention] ?? 3)).map((d) => {
    const own = d.files.filter((p) => left.has(p)).map((p) => left.get(p)!);
    own.forEach((f) => left.delete(f.path));
    return { name: d.name, attention: d.attention, dirs: [], files: [...new Set(own)] };
  }).filter((g) => g.files.length);
  if (left.size) groups.push({ name: tr('Outros arquivos'), dirs: [], files: [...left.values()] });
  return groups;
}

// ---------- Testes ----------
const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|playwright|fixtures|__fixtures__|__snapshots__|__mocks__|testdata)\/|(^|\/)(test_[^/]*\.py|conftest\.py|(vitest|jest|playwright|cypress|karma)\.(config|setup)\.[^/]+)$|[._-](test|spec|e2e-spec|cy|stories\.test)\.[^/]+$|_(test|spec)\.\w+$|[a-z0-9]Tests?\.(php|java|kt|cs|swift|scala)$|\.phpt$|\.snap$/;
export const isTest = (path: string) => TEST_PATH.test(path);

export const isFront = (path: string) => !isTest(path) && /\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|html|hbs|ejs)$/i.test(path);

// Rotas que os arquivos alterados já entregam, nos roteadores por pasta (Next, Nuxt, SvelteKit, Astro).
export function routesOf(paths: string[]) {
  const found = new Map<string, string>();
  for (const path of paths) {
    const m = /(?:^|\/)(?:app|routes)\/(.*?)\/?(?:page|\+page)\.(?:tsx|jsx|js|ts|svelte)$/.exec(path) ?? /(?:^|\/)pages\/((?!api\/|_).*?)(?:\/?index)?\.(?:tsx|jsx|vue|astro)$/.exec(path);
    // grupos "(x)" e espaços "@x" não fazem parte do endereço
    if (m) found.set(`/${m[1].split('/').filter((p) => p && !/^(\(.*\)|@.*)$/.test(p)).join('/')}`, path);
  }
  return [...found].map(([route, file]) => ({ route, file }));
}

const NOT_CODE = /\.(md|mdx|txt|rst|json|lock|ya?ml|toml|csv|svg|xml|snap)$/i;
// Linhas mudadas e onde ficam na versão nova; uma remoção conta na linha que ficou no lugar.
function changedLines(h: Hunk) {
  let next = h.newStart;
  return h.lines.flatMap((l) => {
    const at = l.new ?? next;
    if (l.new) next = l.new + 1;
    return l.type === 'ctx' ? [] : [{ at, type: l.type, blank: !l.text.trim() }];
  });
}
type Changed = ReturnType<typeof changedLines>[number];
// Só a remoção tem folga de uma linha: ela não existe na versão nova, e o modelo pode citar a vizinha de qualquer lado.
const inside = (p: Part, { at, type }: Changed) => p.start == null || (at >= p.start - (type === 'del' ? 1 : 0) && at <= Math.max(p.start, p.end ?? p.start) + (type === 'del' ? 1 : 0));

// Quanto do código mudado está nos trechos: { lines, total, percent }
function shareOf(files: Pick<PrFile, 'path' | 'patch' | 'omitted'>[], parts: Part[], counts: (l: Changed) => boolean): Share {
  let lines = 0, total = 0;
  for (const f of files) {
    if (f.omitted || isTest(f.path) || NOT_CODE.test(f.path)) continue;
    const own = parts.filter((p) => p.file === f.path);
    for (const l of parsePatch(f.patch).flatMap(changedLines)) {
      if (l.blank || !counts(l)) continue;
      total++;
      if (own.some((p) => inside(p, l))) lines++;
    }
  }
  // um trecho pequeno numa PR grande não pode aparecer como zero
  return { lines, total, percent: lines ? Math.max(1, Math.round((lines / total) * 100)) : 0 };
}
export const fragileShare = (files: Pick<PrFile, 'path' | 'patch' | 'omitted'>[], findings: Pick<Finding, 'kind' | 'file' | 'line' | 'end'>[]) =>
  shareOf(files, findings.filter((f) => f.kind === 'fragile' && f.line).map((f) => ({ file: f.file, start: f.line, end: f.end ?? null })), (l) => l.type === 'add');
export const choreShare = (files: Pick<PrFile, 'path' | 'patch' | 'omitted'>[], chores: Part[]) => shareOf(files, chores, () => true);

// O arquivo é chore inteiro, em parte ou em nada. Basta uma linha de fora para não ser inteiro.
export function choreOf(path: string, hunks: Hunk[], chores: Part[]): 'all' | 'some' | null {
  const own = chores.filter((c) => c.file === path);
  const lines = hunks.flatMap(changedLines).filter((l) => !l.blank);
  if (!lines.length) return own.some((c) => c.start == null) ? 'all' : null;
  const hits = lines.filter((l) => own.some((c) => inside(c, l))).length;
  return hits === lines.length ? 'all' : hits ? 'some' : null;
}

const CASE = [/\b(?:it|test|describe|context|scenario)(?:\.\w+)*\s*(?:\([^'"`]*\)\s*)?\(\s*(['"`])(.+?)\1\s*,/, /\b(?:def|function|func)\s+()(test\w*|Test\w*|Benchmark\w*|Fuzz\w*)\s*\(/];
const caseName = (text: string) => CASE.map((re) => re.exec(text)?.[2]).find(Boolean);
const SKIPPED = /\b(?:it|test|describe|context)\.(only|skip|todo|fixme)\b|\b(x(?:it|describe|test)|f(?:it|describe))\s*\(|@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip|Disabled|Ignore)\b|\bt\.Skip\w*\(|markTest(?:Skipped|Incomplete)\(|#\[ignore/;
const ASSERT = /\b(expect|assert\w*|should|verify)\b/;

// O que mudou nos casos de teste, lido só do diff.
export function testChanges(hunks: Hunk[]) {
  const all = hunks.flatMap((h) => h.lines);
  const of = (type: Line['type']) => all.filter((l) => l.type === type);
  const cases = (type: Line['type']) => of(type).flatMap((l) => {
    const name = caseName(l.text);
    return name ? [{ name, line: l.new ?? null }] : [];
  });
  const [added, removed] = [cases('add'), cases('del')];
  const count = (type: Line['type']) => of(type).filter((l) => ASSERT.test(l.text)).length;
  return {
    added: added.filter((a) => !removed.some((r) => r.name === a.name)),
    removed: removed.filter((r) => !added.some((a) => a.name === r.name)),
    skipped: of('add').map((l) => ({ text: l.text.trim(), line: l.new!, mark: SKIPPED.exec(l.text)?.[0] })).filter((l) => l.mark),
    asserts: count('add') - count('del'),
  };
}

// Onde uma linha da versão antiga foi parar na nova; null se ela foi alterada ou removida.
export function shiftLine(hunks: Hunk[], line: number) {
  let offset = 0;
  for (const h of hunks) {
    if (line < h.oldStart) break;
    const same = h.lines.find((l) => l.old === line);
    if (same) return same.new ?? null;
    offset = h.newStart - h.oldStart + h.lines.filter((l) => l.type === 'add').length - h.lines.filter((l) => l.type === 'del').length;
  }
  return line + offset;
}

// ---------- Objetivos: que problema cada bloco resolve ----------
// Primeira e última linha da versão nova em que o bloco muda algo.
function touched(h: Hunk) {
  const at = changedLines(h).map((l) => l.at);
  return [Math.min(...at), Math.max(...at)];
}
const MARGIN = 3; // o modelo conta linhas pelo cabeçalho @@ e pode errar por pouco

// Para cada bloco, os índices dos objetivos a que ele pertence. Trecho sem linhas vale para o arquivo inteiro.
export function hunkGoals(path: string, hunks: Hunk[], goals: Pick<Goal, 'parts'>[]) {
  const parts = goals.flatMap((g, goal) => g.parts.filter((p) => p.file === path).map((p) => ({ ...p, goal })));
  const whole = new Set(parts.filter((p) => p.start == null).map((p) => p.goal));
  return hunks.map((h) => {
    const [from, to] = touched(h);
    const near = (margin: number) => new Set(parts.filter((p) => p.start != null && p.start - margin <= to && (p.end ?? p.start) + margin >= from).map((p) => p.goal));
    const exact = near(0);
    const found = exact.size ? exact : near(MARGIN);
    return [...(found.size ? found : whole)];
  });
}

// [{ goal: índice ou null, files: [{ file, only: Set de blocos ou null se o arquivo inteiro é do grupo }] }]
export function groupByGoal<F extends { path: string; hunks: Hunk[] }>(files: F[], goals: Pick<Goal, 'parts'>[]) {
  const groups: { goal: number | null; files: { file: F; only: Set<number> | null }[] }[] = [...goals.map((_, goal) => ({ goal, files: [] })), { goal: null, files: [] }];
  for (const file of files) {
    if (!file.hunks.length) {
      const owner = goals.findIndex((g) => g.parts.some((p) => p.file === file.path));
      groups.at(owner)!.files.push({ file, only: null }); // -1 é o último grupo, o dos sem objetivo
      continue;
    }
    const byHunk = hunkGoals(file.path, file.hunks, goals);
    groups.forEach((g) => {
      const only = new Set(byHunk.flatMap((own, i) => ((g.goal === null ? !own.length : own.includes(g.goal)) ? [i] : [])));
      if (only.size) g.files.push({ file, only: only.size === file.hunks.length ? null : only });
    });
  }
  return groups.filter((g) => g.files.length);
}

// ---------- Diff mais limpo ----------
// Nestas linguagens o recuo muda o significado, então só o espaço no fim da linha é ignorado.
const INDENTED = /\.(py|pyi|ya?ml|haml|slim|pug|sass|coffee|nim|fs|fsx|hs|mk)$|(^|\/)Makefile$/i;

// Trata como inalteradas as linhas em que só o espaço mudou. A numeração continua a mesma.
export function hideBlank(path: string, hunks: Hunk[]) {
  const norm = INDENTED.test(path) ? (s: string) => s.trimEnd() : (s: string) => s.trim().replace(/\s+/g, ' ');
  return hunks.map((h) => {
    const lines: Line[] = [];
    for (let i = 0; i < h.lines.length; ) {
      if (h.lines[i].type === 'ctx') {
        lines.push(h.lines[i++]);
        continue;
      }
      const dels: Line[] = [], adds: Line[] = [];
      for (; i < h.lines.length && h.lines[i].type !== 'ctx'; i++) (h.lines[i].type === 'del' ? dels : adds).push(h.lines[i]);
      lines.push(...align(dels, adds, norm));
    }
    return { ...h, lines };
  }).filter((h) => h.lines.some((l) => l.type !== 'ctx'));
}
// ponytail: maior subsequência comum em O(n·m); trocas com mais de 1 milhão de pares ficam como estão
function align(dels: Line[], adds: Line[], norm: (s: string) => string): Line[] {
  if (!dels.length || !adds.length || dels.length * adds.length > 1e6) return [...dels, ...adds];
  const [a, b] = [dels.map((l) => norm(l.text)), adds.map((l) => norm(l.text))];
  const size = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) size[i][j] = a[i] === b[j] ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
  const out: Line[] = [];
  let i = 0, j = 0, pending: Line[] = [];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(...pending, { type: 'ctx', text: adds[j].text, old: dels[i++].old, new: adds[j++].new });
      pending = [];
    } else if (j >= b.length || (i < a.length && size[i + 1][j] >= size[i][j + 1])) out.push(dels[i++]);
    else pending.push(adds[j++]); // remoções antes de adições, como no git
  }
  return [...out, ...pending];
}

// Trechos que só mudaram de lugar: 3 linhas ou mais, iguais a menos do recuo. Marca `moved` nas linhas dos dois lados.
const MIN_MOVE = 3;
interface Run { path: string; hunk: Hunk; lines: Line[] }
export function markMoves(files: { path: string; hunks: Hunk[] }[]) {
  const runs = (type: 'add' | 'del') => files.flatMap((f) => f.hunks.flatMap((h) => {
    const out: Run[] = [];
    for (const l of h.lines) {
      if (l.type !== type) continue;
      const last = out.at(-1);
      const n = type === 'add' ? 'new' : 'old';
      if (last && last.lines.at(-1)![n] === l[n]! - 1) last.lines.push(l);
      else out.push({ path: f.path, hunk: h, lines: [l] });
    }
    return out.filter((r) => r.lines.length >= MIN_MOVE);
  }));
  const keyAt = (lines: Line[], i: number) => lines.slice(i, i + MIN_MOVE).map((l) => l.text.trim()).join('\n');
  const index = new Map<string, { run: Run; i: number }[]>();
  for (const run of runs('del')) for (let i = 0; i + MIN_MOVE <= run.lines.length; i++) {
    const key = keyAt(run.lines, i);
    // ponytail: guarda as 20 primeiras origens iguais; mais que isso é código repetitivo
    const same = index.get(key) ?? [];
    if (same.length < 20) index.set(key, [...same, { run, i }]);
  }
  for (const add of runs('add')) for (let j = 0; j + MIN_MOVE <= add.lines.length; ) {
    let best: { run?: Run; i: number; size: number } = { i: 0, size: 0 };
    for (const { run, i } of index.get(keyAt(add.lines, j)) ?? []) {
      let size = 0;
      while (run.lines[i + size] && add.lines[j + size] && !run.lines[i + size].moved && run.lines[i + size].text.trim() === add.lines[j + size].text.trim()) size++;
      if (size > best.size) best = { run, i, size };
    }
    const text = add.lines.slice(j, j + best.size).map((l) => l.text).join('').replace(/[^\p{L}\p{N}]/gu, '');
    if (!best.run || best.size < MIN_MOVE || text.length < 20) { // chaves e linhas vazias se repetem por acaso
      j++;
      continue;
    }
    const { run, i, size } = best;
    const indentOnly = run.hunk === add.hunk;
    for (let k = 0; k < size; k++) {
      const [from, to] = [run.lines[i + k], add.lines[j + k]];
      to.moved = { path: run.path, line: from.old!, first: !k, size, indentOnly } satisfies Moved;
      from.moved = { path: add.path, line: to.new!, first: !k, size, indentOnly };
    }
    j += size;
  }
}
