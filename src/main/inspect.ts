// Inspeção de código na versão da PR: servidor de linguagem quando houver, busca por texto no git quando não.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grepWord, listFiles, readSources, snapshot } from './git.ts';
import { declaredKind } from '../shared/symbols.ts';
import { flattenSymbols, withoutImports, impactOf, symbolsByText } from './impact.ts';
import { extOf, serverFor, startServer } from './lsp.ts';
import { mergeSources } from './sources.ts';
import type { Impact, Inspection, Loc, Place, PrFile, References, Spot } from '../shared/types.ts';
import type { CodeSymbol, Json, Source } from './types.ts';
import { tr } from '../shared/i18n.ts';

export interface Inspector {
  read(loc: Pick<Loc, 'path' | 'external'>): Promise<string | null>;
  inspect(loc: Loc): Promise<Inspection>;
  references(loc: Loc): Promise<References>;
  mentions(word: string): Promise<Spot[]>;
  uses(loc: Loc): Promise<{ confirmed: boolean; items: Spot[] }>;
  symbols(path: string): Promise<CodeSymbol[]>;
  impact(): Promise<Impact>;
  // Empresta a cópia do código; ela só é apagada depois de devolvida.
  borrow(): Promise<{ root: string; giveBack(): unknown }>;
  close(): Promise<void>;
}
type Server = Awaited<ReturnType<typeof startServer>>;

export const CACHE = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'strig');
const MAX_ITEMS = 300;

// Cópias que sobraram de um encerramento forçado.
export async function cleanOldCopies() {
  for (const name of await readdir(CACHE).catch(() => [])) {
    const dir = join(CACHE, name);
    const s = await stat(dir).catch(() => null);
    if (name.startsWith('pr-') && s && Date.now() - s.mtimeMs > 2 * 86400_000) await rm(dir, { recursive: true, force: true });
  }
}

const inside = (dir: string, path: string) => {
  const rel = relative(dir, path);
  return rel && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel) ? rel : null;
};

// Liga as dependências já instaladas no clone. Pacotes do próprio monorepo apontam para a cópia da PR, não para o clone.
export async function linkModules(clone: string, root: string, packages: string[]) {
  const real = await realpath(clone);
  const link = async (from: string, to: string) => {
    const target = await realpath(from).catch(() => null);
    if (!target) return;
    const own = inside(real, target);
    await symlink(own && !own.split(sep).includes('node_modules') ? join(root, own) : target, to).catch(() => {});
  };
  for (const file of packages) {
    const from = join(clone, dirname(file), 'node_modules'), to = join(root, dirname(file), 'node_modules');
    const names = await readdir(from).catch(() => []);
    if (!names.length || (await stat(to).catch(() => null))) continue;
    await mkdir(to);
    for (const name of names.filter((n) => !n.startsWith('.'))) {
      if (!name.startsWith('@')) await link(join(from, name), join(to, name));
      else {
        await mkdir(join(to, name));
        for (const sub of await readdir(join(from, name)).catch(() => [])) await link(join(from, name, sub), join(to, name, sub));
      }
    }
  }
}

export function wordAt(text: string, column: number) {
  for (const m of String(text).matchAll(/[\p{L}\p{N}_$]+/gu)) if (column >= m.index && column <= m.index + m[0].length) return /^\d/.test(m[0]) ? null : { word: m[0], column: m.index };
  return null;
}

// ponytail: reconhece as formas comuns de declaração por texto; quem precisar de mais usa um servidor de linguagem
export function looksLikeDefinition(text: string, word: string) {
  const w = word.replace(/\$/g, '\\$');
  return new RegExp(`(^|[^\\p{L}\\p{N}_.])(function\\*?|class|interface|type|enum|const|let|var|val|def|fn|func|struct|trait|module|namespace|object|record|union|#\\s*define)\\s+(\\([^)]*\\)\\s*)?[*&]?${w}(?![\\p{L}\\p{N}_$])`, 'u').test(text)
    || new RegExp(`^\\s*((public|private|protected|static|async|override|readonly|final|abstract|get|set|export|inline|extern|unsigned|const|void|int|char|bool|string|[A-Z]\\w*)[\\s*]+)*${w}\\s*(<[^>]*>)?\\([^;]*\\)?[^;]*\\{\\s*$`, 'u').test(text);
}

const hoverText = (contents: Json) => [contents ?? []].flat().map((c) => (typeof c === 'string' ? c : c.language ? `\`\`\`${c.language}\n${c.value}\n\`\`\`` : c.value)).filter(Boolean).join('\n\n');

// `sources` e `base`: fontes de servidores e a pasta dos instalados.
export function createInspector({ dir, sha, files }: { dir: string; sha: string; files: Pick<PrFile, 'path'>[] }, sources: Source[] = mergeSources(), base = ''): Inspector {
  const changed = new Set(files.map((f) => f.path));
  const servers = new Map<string, Promise<Server>>(), texts = new Map<string, Promise<string | null>>(), outside = new Set<string>();
  let copy: Promise<{ root: string; cache: string }> | undefined, home: string | undefined, closed = false, holders = 0;

  const workspace = () => (copy ??= (async () => {
    await mkdir(CACHE, { recursive: true, mode: 0o700 });
    home = await mkdtemp(join(CACHE, 'pr-'));
    const root = join(home, 'code'), cache = join(home, 'cache');
    await mkdir(cache);
    await snapshot(dir, sha, root);
    await linkModules(dir, root, (await listFiles(dir, sha)).filter((p) => basename(p) === 'package.json' && !p.includes('node_modules/')).slice(0, 500));
    return { root, cache };
  })());

  // Arquivos da PR vêm do git; os de fora (bibliotecas), do disco, e só os que um servidor apontou.
  const read = (loc: Pick<Loc, 'path' | 'external'>): Promise<string | null> => {
    const key = (loc.external ?? loc.path)!;
    if (loc.external && !outside.has(loc.external)) throw new Error(tr('Arquivo não disponível.'));
    if (!texts.has(key)) texts.set(key, loc.external ? readFile(key, 'utf8').catch(() => null) : readSources(dir, sha, [key]).then((s) => s[key]));
    return texts.get(key)!;
  };
  const lineOf = async (loc: Loc) => (await read(loc))?.split('\n')[loc.line - 1]?.replace(/\r$/, '') ?? '';

  async function server(path: string) {
    const spec = await serverFor(extOf(path), sources, base);
    if (!spec || closed) return null;
    if (!servers.has(spec.name)) servers.set(spec.name, workspace().then(({ root, cache }) => {
      if (closed) throw new Error(tr('PR fechada.'));
      return startServer(spec, root, cache);
    }));
    const s = await servers.get(spec.name)!;
    if (closed) s.stop();
    return s.alive() ? s : null;
  }

  async function toLoc(result: Json, root: string): Promise<Place | null> {
    const uri = result.targetUri ?? result.uri, range = result.targetSelectionRange ?? result.range;
    if (!uri?.startsWith('file:')) return null;
    const file = fileURLToPath(uri);
    const own = inside(root, file) ?? inside(dir, file);
    const at = { line: range.start.line + 1, column: range.start.character };
    if (own && !own.split(sep).includes('node_modules')) return { path: own, ...at, changed: changed.has(own) };
    outside.add(file);
    return { external: file, label: file.slice(file.lastIndexOf('node_modules/') + 1 || 0).replace(/^ode_modules\//, '') || file, ...at };
  }

  // Executa `method` na posição; null quando não há servidor ou ele falhou (a busca por texto assume).
  async function ask(loc: Loc, method: string, extra?: Json): Promise<{ name: string; root: string; result: Json } | null> {
    if (loc.side === 'LEFT') return null; // o servidor vê só a versão nova
    const s = await server((loc.external ?? loc.path)!);
    if (!s) return null;
    const { root } = await workspace();
    const textDocument = s.open(loc.external ?? join(root, loc.path!), (await read(loc)) ?? '');
    return { name: s.name, root, result: await s.request(`textDocument/${method}`, { textDocument, position: { line: loc.line - 1, character: loc.column }, ...extra }) };
  }
  const withText = (list: (Place & { text?: string })[]): Promise<Spot[]> => Promise.all(list.map(async (l) => ({ ...l, text: l.text ?? (await lineOf(l)) })));
  const search = async (word = ''): Promise<(Spot & { path: string })[]> => (await grepWord(dir, sha, word)).map((r) => ({ ...r, changed: changed.has(r.path) }));
  // o que a PR altera primeiro, documentação por último
  const rank = (l: Place) => (l.changed ? 0 : l.external ? 2 : 1) + (/\.(md|mdx|txt|rst|json|lock|ya?ml)$|(^|\/)\.[^/]+$/i.test(l.path ?? '') ? 3 : 0);
  const byRank = <P extends Place>(list: P[]) => list.sort((a, b) => rank(a) - rank(b));
  const same = (a: Place, b: Place) => a.path === b.path && a.external === b.external && a.line === b.line;

  // Usos apontados pelo servidor; null quando ele não resolve o símbolo.
  async function confirmed(loc: Loc): Promise<{ source: string | null; items: Place[] | null }> {
    try {
      const [h, r] = await Promise.all([ask(loc, 'hover'), ask(loc, 'references', { context: { includeDeclaration: true } })]);
      if (h?.result && r?.result?.length) return { source: r.name, items: (await Promise.all(r.result.map((x: Json) => toLoc(x, r.root)))).filter((p): p is Place => !!p) };
    } catch {
      // a busca por texto responde no lugar
    }
    return { source: null, items: null };
  }
  const cleanUp = () => home && rm(home, { recursive: true, force: true });

  const api: Inspector = {
    read,
    async inspect(loc) {
      let hover: string | null = null, definitions: (Place & { text?: string })[] = [], source: string | null = null, problem: string | null = null;
      try {
        const [h, d] = await Promise.all([ask(loc, 'hover'), ask(loc, 'definition')]);
        if (h || d) source = (h ?? d)!.name;
        hover = h?.result ? hoverText(h.result.contents) : null;
        definitions = (await Promise.all([d?.result ?? []].flat().map((r) => toLoc(r, d!.root)))).filter((p): p is Place => !!p);
      } catch (e) {
        problem = (e as Error).message;
      }
      // Sem assinatura, o servidor não resolveu o símbolo (ex.: dependência não instalada) e aponta só para o import.
      const guessed = !hover;
      if (guessed) {
        const found = (await search(loc.word)).filter((r) => looksLikeDefinition(r.text, loc.word!)).slice(0, 20);
        if (found.length) definitions = found;
      }
      return { hover, source, problem, guessed, here: definitions.some((d) => loc.side !== 'LEFT' && same(d, loc)), definitions: await withText(definitions) };
    },
    async references(loc) {
      const { items, source } = await confirmed(loc);
      // O servidor pode não conhecer todos os arquivos; o que só a busca por texto achou vai à parte, sem confirmação.
      const unique = byRank((items ?? []).filter((a, i, all) => all.findIndex((b) => same(a, b)) === i));
      const others = byRank((await search(loc.word)).filter((a) => !unique.some((b) => same(a, b))));
      return { source, total: unique.length, items: await withText(unique.slice(0, MAX_ITEMS)), othersTotal: others.length, others: others.slice(0, MAX_ITEMS) };
    },
    mentions: search,
    async uses(loc) {
      const { items } = await confirmed(loc);
      return { confirmed: !!items, items: await withText(items ?? (await search(loc.word))) };
    },
    async symbols(path) {
      const text = (await read({ path })) ?? '';
      try {
        const s = await server(path);
        if (s) {
          const { root } = await workspace();
          const list = flattenSymbols(await s.request('textDocument/documentSymbol', { textDocument: s.open(join(root, path), text) }));
          const lines = text.split('\n');
          if (list.length) return withoutImports(list, text).map((x) => ({ ...x, kind: declaredKind(lines[x.line - 1] ?? '') ?? x.kind }));
        }
      } catch {
        // idem
      }
      return symbolsByText(text);
    },
    impact: () => (impact ??= impactOf(files as PrFile[], api).catch((e) => {
      impact = null;
      throw e;
    })),
    // Empresta a cópia do código; ela só é apagada depois de devolvida.
    async borrow() {
      holders++;
      let returned = false;
      const giveBack = () => {
        if (returned) return;
        returned = true;
        if (!--holders && closed) return cleanUp();
      };
      try {
        return { root: (await workspace()).root, giveBack };
      } catch (e) {
        await giveBack();
        throw e;
      }
    },
    async close() {
      closed = true;
      for (const s of servers.values()) s.then((x) => x.stop(), () => {});
      await copy?.catch(() => {});
      if (!holders) await cleanUp();
    },
  };
  let impact: Promise<Impact> | null = null;
  return api;
}
