import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { place } from '../shared/repo.ts';
import type { Group, Prep, Domain, PrState, Scenarios, ReviewDomain, StoredReview, Target, Todo } from '../shared/types.ts';
import type { Failure, Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

const pack = promisify(gzip), unpack = promisify(gunzip);
const VERSION = 1; // aumentar quando o formato da análise mudar: as antigas passam a ser ignoradas

// Sem barras no nome do arquivo, a URL colada não consegue apontar para fora da pasta.
// "dono/repo" -> "dono__repo"; "bitbucket:dono/repo" -> "bitbucket~dono__repo"
function key(repo: string) {
  place(repo); // recusa nomes inválidos
  return repo.toLowerCase().replace('/', '__').replace(':', '~');
}

// Em fila: duas gravações seguidas do mesmo arquivo disputariam o temporário.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(action: () => Promise<T>): Promise<T> {
  const job = queue.then(action);
  queue = job.catch(() => {});
  return job;
}
async function write(file: string, data: string | Buffer) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, data, { mode: 0o600 });
  await rename(`${file}.tmp`, file); // uma queda no meio da escrita não estraga o arquivo anterior
}
const writeJson = (file: string, value: unknown) => enqueue(() => write(file, JSON.stringify(value, null, 2)));

// Análises ficam em `.json.gz`, com cerca de um quinto do tamanho; as de versões anteriores, em `.json`.
const writePacked = (file: string, value: unknown) => enqueue(async () => {
  await write(`${file}.gz`, await pack(JSON.stringify(value)));
  await rm(file, { force: true });
});
async function readPacked(file: string): Promise<Json> {
  const data = await readFile(`${file}.gz`).catch((e: Failure) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  return JSON.parse(data ? (await unpack(data)).toString() : await readFile(file, 'utf8'));
}

const clean = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// O nome não pode ter ":", que separa nome e descrição no editor.
export function cleanDomains(list: Json[]): Domain[] {
  const seen = new Set<string>();
  return list
    .map((d) => ({ name: clean(d.name, 60).replace(/\s*:\s*/g, ' - '), description: clean(d.description, 300) }))
    .filter(({ name }) => name && !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
}

// Um aprendizado por item: o que foi dispensado e por quê.
export const cleanLessons = (list: unknown): string[] => [...new Set((Array.isArray(list) ? list : []).map((s) => clean(s, 600)).filter(Boolean))];

export function cleanTodos(list: unknown): Todo[] {
  return (Array.isArray(list) ? list : []).filter((t) => typeof t?.id === 'string' && typeof t.text === 'string' && t.text.trim()).map((t) => {
    const { repo, number, branch, local } = t.target ?? {};
    if (repo) place(repo); // recusa nomes inválidos
    return {
      id: t.id, text: t.text.trim().slice(0, 10_000), done: !!t.done, created: String(t.created), ...(t.note && { note: true }),
      ...(repo && { target: { repo, number, branch, local }, title: clean(t.title, 300) }),
      ...(repo && typeof t.code?.path === 'string' && { code: { path: t.code.path, start: Number(t.code.start), end: Number(t.code.end), code: String(t.code.code).slice(0, 20_000), side: t.code.side === 'LEFT' ? 'LEFT' : 'RIGHT' } }),
    };
  });
}

// item: { repo, number }, { repo, branch } ou { repo, branch, local }
const itemKey = ({ repo, number, branch, local }: Target) => `${key(repo)}__${local ? `local-${encodeURIComponent([local, branch].filter(Boolean).join(' '))}` : branch ? `branch-${encodeURIComponent(branch)}` : Number(number)}`;

export const GROUP_ID = /^[0-9a-f]{16}$/;
const isGroup = (g: Json): g is Group => GROUP_ID.test(g?.id) && !Number.isNaN(Date.parse(g.date)) && Array.isArray(g.items) && g.items.every((i: Json) => typeof i?.repo === 'string' && typeof i.sha === 'string') && typeof g.review?.summary === 'string' && Array.isArray(g.review.findings);

const isReview = (r: Json): r is StoredReview =>
  r?.version === VERSION && typeof r.sha === 'string' && !Number.isNaN(Date.parse(r.date)) && r.usage && typeof r.review?.summary === 'string' &&
  ['domains', 'domain_edges', 'findings', 'flows'].every((k) => Array.isArray(r.review[k])) && r.review.flows.every((f: Json) => Array.isArray(f?.steps) && Array.isArray(f.edges)) && r.review.domains.every((d: Json) => Array.isArray(d?.files)) &&
  (!r.review.goals || (Array.isArray(r.review.goals) && r.review.goals.every((g: Json) => Array.isArray(g?.parts)))) &&
  (!r.review.security || Array.isArray(r.review.security.surfaces)) &&
  (!r.review.layout || Array.isArray(r.review.layout.checks)) &&
  (!r.review.screens || (Array.isArray(r.review.screens) && r.review.screens.every((s: Json) => Array.isArray(s?.clicks) && Array.isArray(s.files)))) &&
  (!r.review.infra || Array.isArray(r.review.infra.items)) &&
  (!r.review.tests || Array.isArray(r.review.tests.gaps)) &&
  (!r.review.update || (Array.isArray(r.review.update.resolved) && typeof r.review.update.changes === 'string'));

const FORMAT = 'strig-knowledge';

export function createStore(dir: string) {
  const reviewFile = (item: Target) => join(dir, 'reviews', `${itemKey(item)}.json`);
  const stateFile = (item: Target) => join(dir, 'state', `${itemKey(item)}.json`);
  const scenariosFile = (item: Target) => join(dir, 'scenarios', `${itemKey(item)}.json`);
  const domainsFile = (repo: string) => join(dir, 'domains', `${key(repo)}.json`);
  const lessonsFile = (repo: string) => join(dir, 'lessons', `${key(repo)}.json`);
  const archiveFile = (repo: string) => join(dir, 'lessons-archive', `${key(repo)}.json`);
  const reposIn = async (folder: string) => (await readdir(join(dir, folder)).catch(() => [])).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5).replace('~', ':').replace('__', '/'));

  const groupFile = (id: string) => {
    if (!GROUP_ID.test(id)) throw new Error(tr('Análise em grupo inválida.'));
    return join(dir, 'groups', `${id}.json`);
  };
  const todosFile = join(dir, 'todos.json');
  const prepsFile = join(dir, 'preps.json');

  const readDomains = async (repo: string) => {
    try {
      return cleanDomains(JSON.parse(await readFile(domainsFile(repo), 'utf8')));
    } catch (error) {
      const e = error as Failure;
      if (e.code === 'ENOENT') return [];
      // não devolve vazio: a próxima análise sobrescreveria o mapa
      throw new Error(tr('Não foi possível ler o mapa de domínios em {domainsFile}: {message}', { domainsFile: domainsFile(repo), message: e.message }));
    }
  };
  const writeDomains = async (repo: string, list: Json) => {
    const domains = cleanDomains(list);
    await writeJson(domainsFile(repo), domains);
    return domains;
  };
  const readLessons = async (repo: string) => {
    try {
      return cleanLessons(JSON.parse(await readFile(lessonsFile(repo), 'utf8')));
    } catch (error) {
      const e = error as Failure;
      if (e.code === 'ENOENT') return [];
      throw new Error(tr('Não foi possível ler os aprendizados em {lessonsFile}: {message}', { lessonsFile: lessonsFile(repo), message: e.message }));
    }
  };
  const writeLessons = async (repo: string, list: Json) => {
    const lessons = cleanLessons(list);
    await writeJson(lessonsFile(repo), lessons);
    return lessons;
  };
  const loadReview = async (item: Target): Promise<StoredReview | null> => {
    try {
      const saved = await readPacked(reviewFile(item));
      return isReview(saved) ? saved : null;
    } catch {
      return null;
    }
  };
  const saveReview = (item: Target, data: Omit<StoredReview, keyof Target>) => writePacked(reviewFile(item), { version: VERSION, ...data, repo: item.repo, number: item.number, branch: item.branch, local: item.local });

  // O nome do arquivo identifica as análises salvas antes de repo e número irem no conteúdo.
  const listReviews = async () => {
    const names = [...new Set((await readdir(join(dir, 'reviews')).catch(() => [])).map((n) => n.replace(/\.gz$/, '')))].filter((n) => n.endsWith('.json'));
    const all = await Promise.all(names.map(async (name) => {
      const [, owner, repo, number] = /^(.+?)__(.+)__(\d+)\.json$/.exec(name) ?? [];
      const saved = await readPacked(join(dir, 'reviews', name)).catch(() => null);
      return isReview(saved) ? { ...saved, repo: saved.repo ?? `${owner}/${repo}`, number: saved.number ?? (number ? Number(number) : undefined) } : null;
    }));
    return all.filter((r) => r !== null).filter((r) => r.repo && (r.number || r.branch || r.local)).sort((a, b) => b.date.localeCompare(a.date));
  };

  return {
    readDomains,
    writeDomains,
    readLessons,
    writeLessons,
    // Troca os aprendizados antigos pelos fundidos e arquiva os originais. Não faz nada se a lista foi editada nesse meio-tempo.
    async replaceLessons(repo: string, old: string[], merged: string[]) {
      const now = await readLessons(repo);
      if (old.some((l, i) => l !== now[i])) return null;
      const archive = await readPacked(archiveFile(repo)).catch((e) => {
        if (e.code === 'ENOENT') return [];
        throw e; // sem arquivar, não troca
      });
      await writePacked(archiveFile(repo), [...archive, { date: new Date().toISOString(), lessons: old }]);
      return writeLessons(repo, [...merged, ...now.slice(old.length)]);
    },
    // Comprime as análises salvas por versões anteriores.
    async packOld() {
      for (const name of (await readdir(join(dir, 'reviews')).catch(() => [])).filter((n) => n.endsWith('.json'))) {
        const file = join(dir, 'reviews', name);
        await enqueue(async () => {
          // se os dois existem, o comprimido é o mais novo
          if (!(await readdir(dirname(file))).includes(`${name}.gz`)) await write(`${file}.gz`, await pack(await readFile(file)));
          await rm(file, { force: true });
        }).catch((e) => console.error(`${name} não foi comprimida:`, e.message));
      }
    },
    // Só acrescenta: o que já está no mapa, inclusive editado à mão, prevalece.
    learnDomains: async (repo: string, found: Pick<ReviewDomain, 'name' | 'responsibility'>[]) => writeDomains(repo, [...(await readDomains(repo)), ...found.map((d) => ({ name: d.name, description: d.responsibility }))]),
    saveReview,
    loadReview,
    listReviews,
    removeReview: (item: Target) => enqueue(() => Promise.all(['', '.gz'].map((end) => rm(reviewFile(item) + end, { force: true })))),
    saveGroup: (group: Group) => writeJson(groupFile(group.id), group),
    // Os mais recentes primeiro. Um arquivo ilegível fica de fora, sem impedir os outros.
    async listGroups(): Promise<Group[]> {
      const names = (await readdir(join(dir, 'groups')).catch(() => [])).filter((n) => GROUP_ID.test(n.slice(0, -5)) && n.endsWith('.json'));
      const all = await Promise.all(names.map((n) => readFile(join(dir, 'groups', n), 'utf8').then((t) => JSON.parse(t) as Json, () => null)));
      return all.filter(isGroup).sort((a, b) => b.date.localeCompare(a.date));
    },
    removeGroup: (id: string) => enqueue(() => rm(groupFile(id), { force: true })),
    async readTodos(): Promise<Todo[]> {
      try {
        return cleanTodos(JSON.parse(await readFile(todosFile, 'utf8')));
      } catch (error) {
        const e = error as Failure;
        if (e.code === 'ENOENT') return [];
        // não devolve vazio: o próximo TODO sobrescreveria a lista
        throw new Error(tr('Não foi possível ler os TODOs em {todosFile}: {message}', { todosFile, message: e.message }));
      }
    },
    async writeTodos(list: unknown) {
      const todos = cleanTodos(list);
      await writeJson(todosFile, todos);
      return todos;
    },
    // Cenários das telas. Se o arquivo estiver ilegível, é erro: ele guarda como desfazer o que foi criado na base.
    readPreps: async (): Promise<Record<string, Prep>> => JSON.parse(await readFile(prepsFile, 'utf8').catch((e: Failure) => {
      if (e.code === 'ENOENT') return '{}';
      throw e;
    })),
    writePreps: (preps: Record<string, Prep>) => writeJson(prepsFile, preps),
    // Rascunhos e arquivos vistos: { drafts, viewed, body }
    readState: async (item: Target): Promise<Partial<PrState>> => JSON.parse(await readFile(stateFile(item), 'utf8').catch(() => '{}')),
    writeState: (item: Target, state: PrState) => writeJson(stateFile(item), state),
    // Os cenários de teste levantados pelo Claude; ilegível é o mesmo que nenhum: dá para levantar de novo.
    readScenarios: async (item: Target): Promise<Scenarios | null> => JSON.parse(await readFile(scenariosFile(item), 'utf8').catch(() => 'null')),
    writeScenarios: (item: Target, value: Scenarios) => writeJson(scenariosFile(item), value),

    async exportAll() {
      const domains: Record<string, Domain[]> = {}, lessons: Record<string, string[]> = {};
      for (const repo of await reposIn('domains')) domains[repo] = await readDomains(repo);
      for (const repo of await reposIn('lessons')) lessons[repo] = await readLessons(repo);
      return { format: FORMAT, version: VERSION, exported: new Date().toISOString(), domains, lessons, reviews: await listReviews() };
    },
    // Junta ao que já existe: edições locais do mapa e análises mais novas prevalecem.
    async importAll(bundle: Json) {
      if (bundle?.format !== FORMAT || bundle.version !== VERSION || typeof bundle.domains !== 'object' || !Array.isArray(bundle.reviews)) throw new Error(tr('Este arquivo não é uma exportação do Strig compatível com esta versão.'));
      for (const [repo, list] of Object.entries(bundle.domains)) await writeDomains(repo, [...(await readDomains(repo)), ...(Array.isArray(list) ? list : [])]);
      for (const [repo, list] of Object.entries(bundle.lessons ?? {})) await writeLessons(repo, [...(Array.isArray(list) ? list : []), ...(await readLessons(repo))]);
      let reviews = 0;
      for (const r of bundle.reviews) {
        if (!isReview(r) || !(Number.isInteger(r.number) || typeof r.branch === 'string' || typeof r.local === 'string')) continue;
        const current = await loadReview(r);
        if (current && current.date >= r.date) continue;
        await saveReview(r, r);
        reviews++;
      }
      return { repos: Object.keys(bundle.domains).length, reviews };
    },
  };
}

const KIND: Record<string, string> = { security: tr('segurança'), fragile: tr('preciosista'), responsive: tr('responsividade'), fluid: tr('fluidez') };
const LEVEL: Record<string, string> = { low: tr('baixo'), medium: tr('médio'), high: tr('alto'), critical: tr('crítico') };
export function toMarkdown({ exported, domains, lessons = {}, reviews }: { exported: string; domains: Record<string, Domain[]>; lessons?: Record<string, string[]>; reviews: StoredReview[] }) {
  const repos = [...new Set([...Object.keys(domains), ...Object.keys(lessons), ...reviews.map((r) => r.repo.toLowerCase())])].sort();
  const out = ['# Conhecimento do Strig', '', tr('Exportado em {exported}.', { exported })];
  for (const repo of repos) {
    out.push('', `## ${repo}`);
    if (domains[repo]?.length) out.push('', '### Domínios', '', ...domains[repo].map((d) => `- **${d.name}**${d.description ? `: ${d.description}` : ''}`));
    if (lessons[repo]?.length) out.push('', '### Aprendizados', '', ...lessons[repo].map((l) => `- ${l}`));
    for (const { number, branch, local, title, date, sha, review: v } of reviews.filter((r) => r.repo.toLowerCase() === repo)) {
      out.push('', `### ${local ? tr('Local: {v0}', { v0: title ?? branch ?? local }) : branch ? tr('Branch {branch}', { branch }) : tr('PR #{number}{v1}', { number, v1: title ? `: ${title}` : '' })}`, '', tr('Analisada em {date}, commit {v1}. Risco {v2}.', { date, v1: sha.slice(0, 7), v2: LEVEL[v.risk] ?? v.risk }), '', v.summary, '', v.rationale);
      if (v.goals && v.goals.length > 1) out.push('', tr('**Problemas que resolve**'), '', ...v.goals.map((g) => `- ${g.title}: ${g.problem}`));
      if (v.infra?.items.length) out.push('', '**Infraestrutura**', '', ...v.infra.items.map((i) => `- (${LEVEL[i.severity] ?? i.severity}) ${i.title}. ${i.detail}${i.action ? tr(' Ação: {action}', { action: i.action }) : ''}`));
      if (v.security) out.push('', tr('**Segurança**'), '', v.security.summary);
      if (v.layout) out.push('', '**Responsividade e fluidez**', '', v.layout.responsive, '', v.layout.fluid);
      if (v.fragility) out.push('', tr('**Código preciosista{v0}**', { v0: v.fragility.percent == null ? '' : `: ${v.fragility.percent}%` }), '', v.fragility.summary);
      if (v.chores?.length) out.push('', `**Chore${v.choreShare ? `: ${v.choreShare.percent}%` : ''}**`, '', ...v.chores.map((c) => `- \`${c.file}${c.start ? `:${c.start}` : ''}\` ${c.why}`));
      if (v.findings.length) out.push('', '**Problemas**', '', ...v.findings.map((f) => tr('- ({v0}) `{file}{v2}` {title}. {detail} Sugestão: {suggestion}', { v0: [LEVEL[f.severity] ?? f.severity, KIND[f.kind ?? ''], f.label].filter(Boolean).join(', '), file: f.file, v2: f.line ? `:${f.line}` : '', title: f.title, detail: f.detail, suggestion: f.suggestion })));
      if (v.flows.length) out.push('', '**Fluxos alterados**', '', ...v.flows.map((f) => `- ${f.name}: ${f.description}`));
    }
  }
  return `${out.join('\n')}\n`;
}
