import './boot.ts';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import icon from '../../build/icon.png?asset';
import { analyzeWithClaudeCode, findClaudeCode } from './claude-code.ts';
import { cleanAnswer, commitResolution, conflictHistory, findConflicts, findUnmerged, report, resolveFiles, resolveTask, writeResolution } from './conflicts.ts';
import { blame, checkClone, diffCommit, diffPaths, diffPr, diffSince, ensureCommits, findClone, git, grepWord, listCommits, listFiles, mergeBase, pushCommit, readGuides, readSources, snapshot } from './git.ts';
import { chatTask, cleanTurns, commentTask, failureTask } from './chat.ts';
import { findApps, startApp, type News } from './preview.ts';
import { assertLocal, cleanScreen, isLocalPage, mask, MAX_ROUNDS, prepTask, runCommand, surroundings, toRound, toUndo } from './scenario.ts';
import { scenariosTask, toScenarios } from './scenarios.ts';
import { findTests, runTests } from './testrun.ts';
import { buildFix, commitFix, fixTask } from './fix.ts';
import { closeScreen, measureScreen, openScenario, openScreen } from './screen.ts';
import { infraFacts, infraText } from './infra.ts';
import { createHosts } from './hosts.ts';
import { identify, listLocal, localMeta } from './local.ts';
import { dropCopies, withRelated } from './related.ts';
import { cleanGroup, groupId, groupTask, MAX_GROUP, sameItem } from './group.ts';
import { cleanLog, describeFiles, needsSource, targetId, toPr } from './pr.ts';
import { choreShare, fragileShare } from '../shared/patch.ts';
import { commitUrl, parsePrUrl, place } from '../shared/repo.ts';
import { analyze, buildPrompt, estimate, friendlyError, MODELS, taskFor } from './analyze.ts';
import { checkCompacted, compactTask, oldLessons } from './compact.ts';
import { explainTask } from './explain.ts';
import { CACHE, cleanOldCopies, createInspector } from './inspect.ts';
import { serverStatus } from './lsp.ts';
import { leakedNames, searchTask, topicTask } from './research.ts';
import { checkSources, diffSources, install, mergeSources, uninstall } from './sources.ts';
import { createStore, toMarkdown } from './store.ts';
import { carryChores, carryFindings, carryGoals, mergeReview, unchanged } from './update.ts';
import type { CallName, Calls, Events } from '../shared/api.ts';
import type { AppState, Loc, TestRun, Pr, Prefs, Prep, PrepCommand, PrItem, Review, SecretName, Settings, Target, Theme } from '../shared/types.ts';
import type { Plan } from './conflicts.ts';
import type { Inspector } from './inspect.ts';
import type { Answer, AskOptions, Clone, Host, Json, Log, Meta, OpenPr, Source, SourceTexts, Task, Work } from './types.ts';
import { LANGS, lang, tr } from '../shared/i18n.ts';

const ENV: Record<SecretName, string> = { github: 'GITHUB_TOKEN', bitbucketUser: 'BITBUCKET_EMAIL', bitbucket: 'BITBUCKET_API_TOKEN', anthropic: 'ANTHROPIC_API_KEY' };
const secrets: Partial<Record<SecretName, string>> = {};
let win: BrowserWindow | undefined, pr: OpenPr | undefined, running: AbortController | undefined;
let loadId = 0;
let plain = false; // o usuário aceitou salvar sem criptografia

const store = createStore(app.getPath('userData'));
const secretsFile = () => join(app.getPath('userData'), 'secrets.bin');
const plainFile = () => join(app.getPath('userData'), 'secrets.json');
const secret = (name: SecretName) => secrets[name] || process.env[ENV[name]];
const { connected, fetchHome, gitAuth, hostOf } = createHosts(secret);

// Sem chaveiro do sistema, o Electron "criptografa" com senha fixa; nesse caso só salva se o usuário pedir.
async function canPersist() {
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
  return safeStorage.isAsyncEncryptionAvailable();
}

async function loadSecrets() {
  try {
    if (await canPersist()) {
      const { result } = await safeStorage.decryptStringAsync(await readFile(secretsFile()));
      Object.assign(secrets, JSON.parse(result));
    } else {
      Object.assign(secrets, JSON.parse(await readFile(plainFile(), 'utf8')));
      plain = true;
    }
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    if (e.code !== 'ENOENT') console.error('Não foi possível ler as credenciais salvas:', e.message);
  }
}

// A assinatura vem primeiro: uma chave esquecida não deve desviar as análises para créditos pagos.
async function provider() {
  const claude = await findClaudeCode();
  return { claude, useApi: !claude?.loggedIn && !!secret('anthropic') };
}

const status = async (): Promise<Settings> => ({
  connected: connected(),
  github: !!secret('github'),
  bitbucket: !!secret('bitbucket'),
  bitbucketUser: secret('bitbucketUser') ?? '',
  anthropic: !!secret('anthropic'),
  saved: (Object.keys(ENV) as SecretName[]).filter((name) => secrets[name]),
  ...(await provider()),
  persistent: await canPersist().catch(() => false),
  plain,
  models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label })),
});

// Erros viram valores: o ipcRenderer prefixa exceções com texto interno do Electron.
const handle = <K extends CallName>(name: K, fn: (...args: Parameters<Calls[K]>) => ReturnType<Calls[K]> | Promise<ReturnType<Calls[K]>>) =>
  ipcMain.handle(name, async (_event, ...args) => {
    try {
      return { ok: true, value: await fn(...(args as Parameters<Calls[K]>)) };
    } catch (e) {
      return { ok: false, error: friendlyError(e) };
    }
  });

// Avisa a tela.
const tell = <E extends keyof Events>(event: E, ...args: Events[E]) => win?.webContents.send(event, ...args);

handle('getSettings', status);
handle('setSettings', async (values) => {
  const next = { ...secrets };
  for (const name of Object.keys(ENV) as SecretName[]) {
    const value = values[name];
    if (typeof value === 'string') next[name] = value.trim();
  }
  const has = (name: SecretName) => !!(next[name] || process.env[ENV[name]]);
  if (has('bitbucket') !== has('bitbucketUser')) throw new Error(tr('Para usar o Bitbucket, informe também {v0}. Nada foi salvo.', { v0: has('bitbucket') ? tr('o e-mail da conta') : tr('o token') }));
  Object.assign(secrets, next);
  if (await canPersist()) {
    await writeFile(secretsFile(), await safeStorage.encryptStringAsync(JSON.stringify(secrets)), { mode: 0o600 });
    plain = false;
  } else {
    plain = values.plain === true;
    if (plain) await writeFile(plainFile(), JSON.stringify(secrets), { mode: 0o600 });
  }
  if (!plain) await rm(plainFile(), { force: true });
  return status();
});
const markReviewed = (items: PrItem[]) => Promise.all(items.map(async (i) => {
  const [saved, state] = await Promise.all([store.loadReview(i), store.readState(i)]);
  const touched = !!(Object.keys(state.viewed ?? {}).length || state.seen?.length || state.drafts?.length);
  return { ...i, reviewed: saved?.date ?? null, outdated: !!saved && !!i.sha && !saved.sha.startsWith(i.sha), touched };
}));
handle('home', async () => {
  const { failed, ...home } = await fetchHome();
  home.notes.unshift(...failed.map((f) => tr('As listas do {name} não carregaram. {friendlyError}', { name: f.name, friendlyError: friendlyError(f.error) })));
  for (const group of [home.toReview, home.done, home.mine]) group.items = await markReviewed(group.items);
  return home;
});
handle('repoPrs', async (repo) => {
  const [api, auth] = hostOf(repo);
  return markReviewed(await api.fetchRepoPrs(repo, auth));
});
handle('branches', (repo) => {
  const [api, auth] = hostOf(repo);
  return api.fetchBranches(repo, auth);
});
handle('savedReviews', async () => (await store.listReviews()).map(({ repo, number, branch, local, title, date, review }) => ({ repo, number, branch, local, title, date, risk: review.risk })));
handle('removeReview', async (item) => void (await store.removeReview(item)));
handle('getTodos', () => store.readTodos());
handle('setTodos', (list) => store.writeTodos(list));
handle('getDomains', (repo) => store.readDomains(repo));
handle('setDomains', (repo, list) => store.writeDomains(repo, list));
handle('getLessons', (repo) => store.readLessons(repo));
handle('setLessons', (repo, list) => store.writeLessons(repo, list));
handle('addLesson', async (repo, lesson) => store.writeLessons(repo, [...(await store.readLessons(repo)), lesson]));

// Uma busca por PR carregada; em caso de falha, a próxima chamada tenta de novo.
const sourceCache = new WeakMap<object, Promise<SourceTexts>>();
function sourcesOf(target: Pick<OpenPr, 'dir' | 'sha' | 'files'>): Promise<SourceTexts> {
  if (!sourceCache.has(target)) {
    const promise = readSources(target.dir, target.sha, target.files.filter(needsSource).map((f) => f.path));
    promise.catch(() => sourceCache.delete(target));
    sourceCache.set(target, promise);
  }
  return sourceCache.get(target)!;
}

// Onde está o clone de cada repositório: { "dono/repo": "/caminho", "bitbucket:dono/repo": "/caminho" }
const clonesFile = () => join(app.getPath('userData'), 'clones.json');
const readClones = async (): Promise<Record<string, string>> => JSON.parse(await readFile(clonesFile(), 'utf8').catch(() => '{}'));

handle('pickClone', async (repo) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: tr('Pasta do clone de {path}', { path: place(repo).path }), properties: ['openDirectory'] });
  if (canceled) return false;
  const { dir } = await checkClone(filePaths[0], repo);
  await saveClone(repo, dir);
  return true;
});
const saveClone = async (repo: string, dir: string) => writeFile(clonesFile(), JSON.stringify({ ...(await readClones()), [repo.toLowerCase()]: dir }, null, 2));

// Outros projetos que o Claude pode consultar com cada repositório: { "dono/repo": ["/caminho", ...] }
const relatedFile = () => join(app.getPath('userData'), 'related.json');
const readRelated = async (): Promise<Record<string, string[]>> => JSON.parse(await readFile(relatedFile(), 'utf8').catch(() => '{}'));
const MAX_RELATED = 10;
async function changeRelated(repo: string, change: (list: string[]) => string[]) {
  const all = await readRelated(), key = repo.toLowerCase();
  all[key] = change(all[key] ?? []);
  if (!all[key].length) delete all[key];
  await writeFile(relatedFile(), JSON.stringify(all, null, 2));
}
handle('related', async () => {
  const clones = await readClones(), related = await readRelated();
  return Object.keys(clones).sort().map((repo) => ({ repo, dirs: related[repo] ?? [] }));
});
handle('addRelated', async (repo) => {
  const clone = (await readClones())[repo.toLowerCase()];
  if (!clone) throw new Error(tr('Informe antes a pasta do clone deste repositório.'));
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: tr('Projeto relacionado a {repo}', { repo: place(repo).path }), properties: ['openDirectory'] });
  if (canceled) return false;
  const dir = (await git(filePaths[0], ['rev-parse', '--show-toplevel']).catch(() => {
    throw new Error(tr('A pasta {dir} não é um repositório git.', { dir: filePaths[0] }));
  })).trim();
  await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => {
    throw new Error(tr('A pasta {dir} ainda não tem nenhum commit.', { dir }));
  });
  if (realpathSync(dir) === realpathSync(clone)) throw new Error(tr('Essa é a pasta do próprio repositório.'));
  await changeRelated(repo, (list) => {
    if (list.includes(dir)) return list;
    if (list.length >= MAX_RELATED) throw new Error(tr('Cada repositório aceita até {n} projetos relacionados.', { n: MAX_RELATED }));
    return [...list, dir];
  });
  return true;
});
// Os projetos relacionados ao repositório da PR, com as branches escolhidas nela.
async function relatedOf(target: Target) {
  const dirs = ((await readRelated())[target.repo.toLowerCase()] ?? []).filter((d) => existsSync(d));
  const chosen = (await store.readState(target)).related ?? {};
  return dirs.map((dir) => ({ dir, refs: Array.isArray(chosen[dir]) ? chosen[dir].filter((r) => typeof r === 'string') : [] }));
}
// Branches locais e remotas de um projeto relacionado, as mais recentes primeiro. Só de pastas já relacionadas ao repositório.
handle('relatedBranches', async (repo, dir) => {
  if (!(await readRelated())[repo.toLowerCase()]?.includes(dir)) throw new Error(tr('Este projeto não está relacionado a {repo}.', { repo }));
  const refs = (await git(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])).split('\n');
  return refs.filter((r) => r && !r.endsWith('/HEAD') && r !== 'origin').slice(0, 500);
});
handle('removeRelated', (repo, dir) => changeRelated(repo, (list) => list.filter((d) => d !== dir)));

// ---------- Código desta máquina ----------
// O que há para revisar em cada clone conhecido: alterações, branches com commits próprios e stashes.
handle('localList', async () => Promise.all(Object.entries(await readClones()).map(async ([repo, dir]) => {
  try {
    if (!existsSync(dir)) throw new Error(tr('A pasta {dir} não existe mais.', { dir }));
    return { repo, dir, ...(await listLocal(await checkClone(dir, repo))) };
  } catch (e) {
    return { repo, dir, error: friendlyError(e) };
  }
})));
handle('addLocal', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: tr('Pasta de um repositório'), properties: ['openDirectory'] });
  if (canceled) return null;
  const { dir, repo } = await identify(filePaths[0]);
  await saveClone(repo, dir);
  return repo;
});

function parseTarget(target: string | Target): Target {
  if (typeof target === 'string') return parsePrUrl(target);
  const { repo, number, branch, local } = target;
  place(repo); // recusa nomes inválidos
  if (local) {
    if (!/^(work|branch|stash:[0-9a-f]{40,64})$/.test(local) || (local === 'branch') !== !!branch) throw new Error(tr('Item local inválido.'));
    return { repo, branch, local };
  }
  if (branch) return { repo, branch };
  if (!Number.isInteger(number)) throw new Error(tr('PR inválida.'));
  return { repo, number };
}
const fetchMeta = (ref: Target, clone: Clone): Promise<Meta> => {
  if (ref.local) return localMeta(clone, ref);
  const [api, auth] = hostOf(ref.repo);
  return ref.branch ? api.fetchBranchMeta(ref, auth) : api.fetchPrMeta(ref, auth);
};

// target: URL de uma PR, { repo, number }, { repo, branch } ou { repo, branch, local }
handle('load', async (target) => {
  const id = ++loadId;
  pr = undefined;
  const ref = parseTarget(target);
  const item = { repo: ref.repo, number: ref.number, branch: ref.branch, local: ref.local };
  const saved = await store.loadReview(item);
  const clone = await findClone(item.repo, await readClones());
  let loaded: OpenPr;
  try {
    if (!clone && !saved) return { needsClone: item.repo };
    if (!clone) throw new Error(tr('O clone deste repositório não foi encontrado.'));
    if (!(await readClones())[item.repo.toLowerCase()]) await saveClone(item.repo, clone.dir);
    loaded = await openTarget(ref, clone);
  } catch (e) {
    if (!saved) throw e;
    // A análise salva continua legível sem internet, sem clone ou depois que a branch sumiu.
    return { ...item, id: targetId(ref), title: saved.title ?? item.branch ?? (item.local ? tr('Item local') : tr('PR #{number}', { number: item.number })), base: '', head: '', sha: saved.sha, additions: 0, deletions: 0, files: [], guides: [], saved: { ...saved, stale: false }, state: {}, unavailable: friendlyError(e) } satisfies Pr;
  }
  if (id === loadId) {
    pr = loaded;
    if (preview && preview.state.id !== loaded.id) stopPreview(); // a prévia é da PR aberta
    if (testing && testing.state.id !== loaded.id) stopTests(); // e os testes também
  }
  return { ...loaded, guides: Object.keys(loaded.guides), status: loaded.state, state: await store.readState(item), saved: saved && { ...saved, stale: saved.sha !== loaded.sha }, groups: await groupNotes(item, loaded.sha) };
});

// Metadados, diff e commits de uma PR, branch ou código local, a partir do clone.
async function openTarget(ref: Target, clone: Clone): Promise<OpenPr> {
  const meta = await fetchMeta(ref, clone);
  const files = await diffPr(clone, meta.base.sha, meta.head.sha, gitAuth(ref.repo), meta.head.from);
  const from = await mergeBase(clone.dir, meta.base.sha, meta.head.sha);
  return { ...toPr(ref, meta, files), mergeBase: from, commits: ref.local && ref.local !== 'branch' ? [] : await listCommits(clone.dir, from, meta.head.sha), headRepo: meta.head.repo, skipped: meta.skipped, dir: clone.dir, remote: clone.remote, from: meta.head.from, baseSha: meta.base.sha, guides: await readGuides(clone.dir, meta.base.sha) };
}

// ---------- Análise em grupo ----------
// Os grupos de que a PR fez parte, com os apontamentos dela. `stale`: a PR mudou desde então.
async function groupNotes(item: Target, sha?: string) {
  return (await store.listGroups().catch(() => [])).flatMap((g) => {
    const i = g.items.findIndex((x) => sameItem(x, item));
    if (i < 0) return [];
    const findings = g.review.findings.filter((f) => f.pr === i).map(({ pr: _, ...f }) => ({ ...f, group: g.id }));
    return [{ id: g.id, date: g.date, count: g.items.length, summary: g.review.summary, findings, stale: !!sha && g.items[i].sha !== sha }];
  });
}
handle('groups', () => store.listGroups());
handle('removeGroup', (id) => store.removeGroup(id));
handle('groupAnalyze', async (items, model, explore) => {
  if (!Array.isArray(items) || items.length < 2 || items.length > MAX_GROUP) throw new Error(tr('Escolha de 2 a {n} PRs.', { n: MAX_GROUP }));
  const refs = items.map(parseTarget);
  if (running) throw new Error(tr('Já há uma análise em andamento.'));
  running = new AbortController();
  const { signal } = running;
  let tmp: string | undefined;
  try {
    const clones = await readClones();
    const prs = await Promise.all(refs.map(async (ref) => {
      const clone = await findClone(ref.repo, clones);
      if (!clone) throw new Error(tr('O clone de {repo} não foi encontrado. Abra uma PR dele uma vez para informar a pasta.', { repo: ref.repo }));
      return openTarget(ref, clone);
    }));
    if (signal.aborted) throw new Error(tr('Análise cancelada.'));
    // com acesso ao código, cada PR vai numa cópia própria: a primeira é a pasta atual, as outras entram com --add-dir
    let roots: string[] | undefined;
    if (explore && !(await provider()).useApi) {
      await mkdir(CACHE, { recursive: true, mode: 0o700 });
      const home = (tmp = await mkdtemp(join(CACHE, 'pr-group-')));
      roots = await Promise.all(prs.map(async (p, i) => {
        const root = join(home, `${i + 1}-${basename(p.repo)}`);
        await snapshot(p.dir, p.sha, root);
        return root;
      }));
    }
    const groupItems = prs.map(({ repo, number, branch, local, title, sha }) => ({ repo, number, branch, local, title, sha }));
    const { review, usage } = await askClaude(groupTask(prs, roots), model, { signal, onProgress: (chars, step) => tell('progress', chars, step) });
    const { plan: _, ...lasting } = usage; // o uso do plano só vale no momento da análise
    const group = { id: groupId(groupItems), date: new Date().toISOString(), items: groupItems, review: cleanGroup(review, groupItems), usage: lasting };
    await store.saveGroup(group);
    return group;
  } finally {
    running = undefined;
    if (tmp) track(rm(tmp, { recursive: true, force: true }));
  }
});

// A tela diz em qual PR está: se outra tiver sido carregada nesse meio-tempo, nada é enviado à PR errada.
function current(id: string): OpenPr {
  if (!pr || pr.id !== id) throw new Error(tr('Esta PR não está mais aberta. Abra-a de novo.'));
  return pr;
}
const currentPr = (id: string) => {
  const target = current(id);
  if (!target.number) throw new Error(target.local ? tr('Isto só existe na sua máquina.') : tr('Esta branch ainda não tem PR.'));
  return target;
};
const text = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(tr('O comentário está vazio.'));
  return value;
};
// Chama o provedor da PR aberta.
const onPr = <R>(id: string, run: (api: Host, target: OpenPr, auth: Parameters<Host['mergePr']>[2]) => Promise<R>) => {
  const target = currentPr(id);
  const [api, auth] = hostOf(target.repo);
  return run(api, target, auth);
};
handle('discussion', (id) => onPr(id, (api, pr, auth) => api.fetchDiscussion(pr, auth)));
// Devolve algo só se a revisão foi enviada pela metade: { sent, body, error }
handle('submitReview', async (id, review) => {
  const done = await onPr(id, (api, pr, auth) => api.submitReview(pr, review, auth));
  return done?.error ? { sent: done.sent, body: done.body, error: friendlyError(done.error) } : null;
});
handle('comment', async (id, body) => void (await onPr(id, (api, pr, auth) => api.postComment(pr, text(body), auth))));
handle('reply', async (id, commentId, body) => void (await onPr(id, (api, pr, auth) => api.postReply(pr, commentId, text(body), auth))));
handle('resolve', async (id, threadId, resolved) => void (await onPr(id, (api, pr, auth) => api.setResolved(pr, threadId, resolved, auth))));
handle('saveState', ({ repo, number, branch, local }, state) => store.writeState({ repo, number, branch, local }, state));
const commitOf = (target: OpenPr, sha: string) => {
  if (!target.commits.some((c) => c.sha === sha)) throw new Error(tr('Este commit não é da PR.'));
  return sha;
};
handle('file', async (id, path, commit) => {
  const target = current(id);
  return (await readSources(target.dir, commit ? commitOf(target, commit) : target.sha, [String(path)]))[path];
});
// Um commit da PR. `forward` leva as linhas dele à versão atual, onde os comentários são feitos.
handle('commit', async (id, sha) => {
  const target = current(id);
  const files = describeFiles(await diffCommit(target.dir, commitOf(target, sha)));
  const forward = await diffPaths(target.dir, sha, target.sha, [...new Set([...files, ...target.files].map((f) => f.path))]);
  const inPr = new Map(target.files.map((f) => [f.path, f]));
  return { commit: sha, files: files.map((f) => ({ ...f, hash: inPr.get(f.path)?.hash ?? f.hash })), commits: target.commits.filter((c) => c.sha === sha), forward: forward.map(({ path, previous, status, patch }) => ({ path, previous, status, patch })) };
});
// Variáveis, bibliotecas, build e CI: calculado uma vez por PR carregada.
const infraCache = new WeakMap<OpenPr, ReturnType<typeof infraFacts>>();
function infraOf(target: OpenPr) {
  if (!infraCache.has(target)) {
    const read = (sha: string) => async (path: string) => (await readSources(target.dir, sha, [path]))[path];
    const promise = infraFacts(target.files, {
      before: read(target.mergeBase), after: read(target.sha), paths: () => listFiles(target.dir, target.sha),
      inBase: (word) => grepWord(target.dir, target.mergeBase, word), inHead: (word) => grepWord(target.dir, target.sha, word),
    });
    promise.catch(() => infraCache.delete(target));
    infraCache.set(target, promise);
  }
  return infraCache.get(target)!;
}
handle('infra', (id) => infraOf(current(id)));

// ---------- Checks e merge ----------
handle('checks', (id) => onPr(id, (api, pr, auth) => api.fetchChecks(pr, auth)));
const logs = new Map<string, Log>(); // o log de um job terminado não muda
async function logOf(id: string, job: number | string) {
  const key = `${currentPr(id).repo} ${job}`;
  if (!logs.has(key)) {
    if (logs.size > 20) logs.clear();
    logs.set(key, cleanLog(await onPr(id, (api, pr, auth) => api.fetchJobLog(pr, job, auth))));
  }
  return logs.get(key)!;
}
handle('checkLog', logOf);
handle('explainCheck', async (id, job, name, model) => {
  const log = await logOf(id, job);
  const { review, usage } = await askFromPanel(id, JSON.stringify(['check', job, model]), model, (target) => failureTask(target, String(name), log));
  return { ...review, usage };
});
handle('mergeInfo', (id) => onPr(id, (api, pr, auth) => api.fetchMergeInfo(pr, auth)));
handle('merge', async (id, options) => ({ queued: !!(await onPr(id, (api, pr, auth) => api.mergePr(pr, options, auth))).queued }));

handle('exportKnowledge', async (markdown) => {
  const day = new Date().toISOString().slice(0, 10);
  const { canceled, filePath } = await dialog.showSaveDialog(win!, {
    title: tr('Exportar conhecimento'),
    defaultPath: join(app.getPath('home'), `strig-${day}.${markdown ? 'md' : 'json'}`),
    filters: [markdown ? { name: 'Markdown', extensions: ['md'] } : { name: 'JSON', extensions: ['json'] }],
  });
  if (canceled) return null;
  const bundle = await store.exportAll();
  await writeFile(filePath, markdown ? toMarkdown(bundle) : JSON.stringify(bundle, null, 2), { mode: 0o600 });
  return { path: filePath, repos: Object.keys(bundle.domains).length, reviews: bundle.reviews.length };
});
handle('importKnowledge', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: tr('Importar conhecimento'), properties: ['openFile'], filters: [{ name: tr('Exportação do Strig'), extensions: ['json'] }] });
  if (canceled) return null;
  let bundle: unknown;
  try {
    bundle = JSON.parse(await readFile(filePaths[0], 'utf8'));
  } catch {
    throw new Error(tr('O arquivo não é um JSON válido.'));
  }
  return store.importAll(bundle);
});

// O que a PR mudou desde um commit, no formato de uma PR: guardado por PR carregada.
type Scope = OpenPr & { approximate: boolean };
const changeCache = new WeakMap<OpenPr, Map<string, Promise<Scope>>>();
function changesOf(target: OpenPr, since: string): Promise<Scope> {
  if (!changeCache.has(target)) changeCache.set(target, new Map());
  const cache = changeCache.get(target)!;
  if (!cache.has(since)) {
    const promise = diffSince(target, target.baseSha, since, target.sha, gitAuth(target.repo)).then(({ files, commits, approximate }) => {
      const inPr = new Map(target.files.map((f) => [f.path, f]));
      // sem a versão antiga na base atual, sobra ruído da branch de destino: fica só o que é da PR
      const list = describeFiles(approximate ? files.filter((f) => inPr.has(f.path)) : files);
      return { ...target, files: list.map((f) => ({ ...f, hash: inPr.get(f.path)?.hash ?? f.hash })), commits, approximate };
    });
    promise.catch(() => cache.delete(since));
    cache.set(since, promise);
  }
  return cache.get(since)!;
}
handle('changes', async (id, since) => {
  const { files, commits, approximate } = await changesOf(current(id), since);
  return { since, files, commits, approximate };
});
handle('head', async (id) => (await fetchMeta(current(id), current(id))).head.sha);

// Reúne o que vai ao modelo: a PR inteira ou, com `onlyNew`, o que mudou desde a última análise.
async function prepare(target: OpenPr, full: boolean, onlyNew: boolean): Promise<{ work: Work; sources: SourceTexts }> {
  let scope: OpenPr = target, update: Work['update'];
  if (onlyNew) {
    const saved = await store.loadReview(target);
    if (!saved) throw new Error(tr('Esta PR ainda não tem análise para atualizar.'));
    if (saved.sha === target.sha) throw new Error(tr('Não há commits novos desde a última análise.'));
    scope = await changesOf(target, saved.sha);
    const old = saved.review.findings.map((f) => f.file);
    old.push(...(saved.review.goals ?? []).flatMap((g) => g.parts.map((p) => p.file)), ...(saved.review.chores ?? []).map((c) => c.file));
    const paths = [...new Set([...old, ...scope.files.filter((f) => f.previous && old.includes(f.previous)).map((f) => f.path)])];
    const moved = await diffPaths(target.dir, saved.sha, target.sha, paths);
    update = { review: saved.review, usage: saved.usage, since: saved.sha, date: saved.date, commits: scope.commits, files: target.files.map((f) => f.path), findings: carryFindings(saved.review.findings, moved), goals: carryGoals(saved.review.goals, moved), chores: carryChores(saved.review.chores, moved) };
  }
  const sources = full ? await sourcesOf(scope) : {};
  // a detecção é só um apoio ao modelo: se falhar, a análise segue sem ela
  const infra = await infraOf(target).then(infraText, () => '');
  return { work: { ...scope, all: target.files, update, infra, domains: await store.readDomains(target.repo), lessons: await store.readLessons(target.repo) }, sources };
}

handle('estimate', async (model, full, onlyNew) => {
  const target = pr;
  if (!target) throw new Error(tr('Carregue uma PR primeiro.'));
  const { work, sources } = await prepare(target, full, onlyNew);
  if (onlyNew && !work.files.length) return { tokens: 0, cost: null, fits: true, missing: 0 };
  const missing = Object.values(sources).filter((s) => s === null).length;
  // ponytail: sem chave não há contagem exata; 3 caracteres por token é só ordem de grandeza
  if (!(await provider()).useApi) return { tokens: Math.ceil(buildPrompt(work, sources).length / 3), cost: null, fits: true, missing };
  return { ...(await estimate(taskFor(work, sources), model, secret('anthropic'))), missing };
});
// Uma falha ao salvar não pode descartar a análise, que já consumiu tokens.
async function keep({ id, repo, number, branch, local, sha, title, update, all }: Work, { review: answer, usage }: Answer) {
  const review: Review = update ? mergeReview(update, answer) : answer;
  if (review.fragility) review.fragility = { ...review.fragility, ...fragileShare(all, review.findings) };
  if (review.chores) review.choreShare = choreShare(all, review.chores);
  const { plan, ...lasting } = usage; // o uso do plano só vale no momento da análise
  const date = new Date().toISOString();
  const result = { id, sha, review, usage, date };
  try {
    await store.saveReview({ repo, number, branch, local }, { sha, title, date, review, usage: lasting });
    await store.learnDomains(repo, review.domains);
    return result;
  } catch (e) {
    return { ...result, warning: tr('A análise terminou, mas não foi salva por completo: {message}', { message: (e as Error).message }) };
  }
}

async function askClaude(task: Task, model: string, options: AskOptions, target?: Target): Promise<Answer> {
  const { claude, useApi } = await provider();
  if (useApi) return analyze(task, model, secret('anthropic'), options);
  if (!claude) throw new Error(tr('Claude Code não encontrado. Instale-o ou informe uma chave da API em Configurações.'));
  if (!claude.loggedIn) throw new Error(tr('O Claude Code não está conectado à sua conta. Rode no terminal: {bin} auth login', { bin: claude.bin }));
  if (options.signal.aborted) throw new Error(tr('Análise cancelada.'));
  return analyzeWithClaudeCode(claude.bin, await withRelated(task, target ? await relatedOf(target) : []), model, options);
}

// Depois de uma análise, em segundo plano. Uma falha só é tentada de novo quando o app reabrir, para não gastar o plano à toa.
const compacting = new Map<string, AbortController>();
async function compactLessons(repo: string) {
  const id = repo.toLowerCase();
  const old = oldLessons(await store.readLessons(repo));
  if (!old.length || compacting.has(id) || !win) return;
  const mine = new AbortController();
  compacting.set(id, mine);
  const { review } = await askClaude(compactTask(old), 'claude-sonnet-5-6', { signal: mine.signal, onProgress: () => {} });
  const merged = checkCompacted(old, review);
  if (await store.replaceLessons(repo, old, merged)) tell('compacted', repo, old.length, merged.length);
  compacting.delete(id);
}

handle('analyze', async (model, full, onlyNew, explore) => {
  const target = pr;
  if (!target) throw new Error(tr('Carregue uma PR primeiro.'));
  if (running) throw new Error(tr('Já há uma análise em andamento.'));
  running = new AbortController();
  const explorer = inspectorOf(target.id).api;
  let copy: Awaited<ReturnType<Inspector['borrow']>> | undefined;
  try {
    const { signal } = running;
    const { work, sources } = await prepare(target, full, onlyNew);
    if (work.update && !work.files.length) return await keep(work, { review: unchanged(work.update), usage: work.update.usage });
    if (signal.aborted) throw new Error(tr('Análise cancelada.'));
    const options: AskOptions = { signal, onProgress: (chars, step) => tell('progress', chars, step) };
    // a consulta ao repositório usa as ferramentas do Claude Code; pela chave da API, vai só o texto
    if (explore && !(await provider()).useApi) copy = await explorer.borrow();
    if (signal.aborted) throw new Error(tr('Análise cancelada.'));
    const result = await keep(work, await askClaude(taskFor(work, sources, copy?.root), model, options, target));
    compactLessons(target.repo).catch((e) => console.error('Aprendizados não compactados:', e.message));
    return result;
  } finally {
    running = undefined;
    await copy?.giveBack();
  }
});
handle('cancel', () => void running?.abort());

// ---------- Conflitos ----------
interface Found { plan: Plan; made?: { branch: string; sha: string } }
const plans = new WeakMap<OpenPr, Found>();
async function conflictsOf(target: OpenPr): Promise<Plan> {
  if (target.local === 'work') return findUnmerged(target.dir);
  if (target.local?.startsWith('stash:')) return { labels: { a: '', b: '' }, files: [], total: 0 };
  let tip = target.baseSha;
  if (!target.local) {
    // a versão atual da branch de destino: a que vem com a PR pode ser antiga
    const [api, auth] = hostOf(target.repo);
    tip = (await api.fetchBranchMeta({ repo: target.repo, branch: target.base }, auth)).head.sha;
    await ensureCommits(target, [tip], gitAuth(target.repo));
  }
  return findConflicts(target.dir, target.sha, tip, { a: target.head, b: target.base });
}
const planOf = (id: string) => {
  const found = plans.get(current(id));
  if (!found?.plan.total && !found?.plan.files?.length) throw new Error(tr('Não há conflitos carregados. Recarregue.'));
  return found;
};
// Para a tela: os trechos e as versões, sem os objetos do git
handle('conflicts', async (id) => {
  const target = current(id);
  const plan = await conflictsOf(target);
  plans.set(target, { plan });
  const { kind, state, labels, total, files } = plan;
  // mudou algum dos lados: as escolhas guardadas deixam de valer
  const key = files.map((f) => [f.path, ...([1, 2, 3] as const).map((n) => f.stages[n]?.oid ?? '')].join(' ')).join('\n');
  return { kind, state, labels, total, key: createHash('sha256').update(key).digest('hex').slice(0, 16), files: files.map(({ path, ids, parts, kept, deletedBy, generated, special }) => ({ path, ids, parts, kept: kept?.slice(0, 20_000), deletedBy, generated, special })) };
});
handle('resolveConflicts', async (id, model, explore) => {
  const target = current(id);
  const { plan } = planOf(id);
  if (running) throw new Error(tr('Já há uma análise em andamento.'));
  const mine = (running = new AbortController());
  let tmp: string | undefined;
  try {
    const { signal } = mine;
    const history = await conflictHistory(plan, target.dir);
    if (explore && !(await provider()).useApi) {
      await mkdir(CACHE, { recursive: true, mode: 0o700 });
      tmp = await mkdtemp(join(CACHE, 'pr-'));
      await snapshot(target.dir, plan.tree ?? target.sha, join(tmp, 'code'));
    }
    const { review, usage } = await askClaude(resolveTask(plan, history, tmp ? join(tmp, 'code') : undefined), model, { signal, onProgress: (chars, step) => tell('progress', chars, step) }, target);
    return { ...cleanAnswer(plan, review), usage };
  } finally {
    running = undefined;
    if (tmp) await rm(tmp, { recursive: true, force: true });
  }
});
// picks: a decisão de cada conflito; answer e edited só servem ao relatório
handle('applyConflicts', async (id, picks, answer, edited) => {
  const target = current(id);
  const found = planOf(id);
  const { plan } = found;
  const files = resolveFiles(plan, picks);
  const text = report(plan, answer, picks, edited);
  if (plan.kind === 'work') {
    const now = await findUnmerged(target.dir);
    if (JSON.stringify([...now.files.map((f) => [f.path, f.stages])]) !== JSON.stringify(plan.files.map((f) => [f.path, f.stages]))) throw new Error(tr('Os conflitos da pasta mudaram desde que você os abriu. Recarregue antes de aplicar.'));
    const backup = join(app.getPath('userData'), 'backup', new Date().toISOString().replace(/[:.]/g, '-'));
    const { saved } = await writeResolution(plan, files, backup);
    return { kind: 'work', state: plan.state, report: text, backup: saved.length ? backup : null, files: files.map((f) => f.path) };
  }
  const tmp = await mkdtemp(join(tmpdir(), 'strig-index-'));
  try {
    const name = `strig/${target.number ? `pr-${target.number}` : target.head.replace(/[^\w./-]+/g, '-')}-conflitos`;
    const made = await commitResolution(target.dir, plan, files, { tmp, name, message: tr('Merge {base} em {head}\n\nConflitos resolvidos com o Strig.\n\n{text}\n', { base: target.base, head: target.head, text }) });
    found.made = made;
    return { kind: 'merge', ...made, report: text, canPush: !target.local && !!target.headRepo, to: target.headRepo };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
// Só envia o commit que acabou de ser criado aqui.
handle('pushConflicts', async (id) => {
  const target = current(id);
  const { made } = planOf(id);
  if (!made || target.local || !target.headRepo) throw new Error(tr('Não há resolução para enviar.'));
  await pushCommit(target, target.from ?? target.remote, made.sha, target.head, gitAuth(target.repo));
});

// Limpezas em andamento: o app só fecha depois delas, mesmo que se peça para sair duas vezes.
const cleaning = new Set<Promise<void>>();
const track = (job: Promise<void> | undefined) => {
  if (!job) return undefined;
  const p: Promise<void> = job.finally(() => cleaning.delete(p));
  cleaning.add(p);
  return p;
};

// ---------- Telas ----------
let preview: { state: AppState; stop(): Promise<void> } | undefined; // uma por vez
const stopPreview = async () => {
  const old = preview;
  preview = undefined;
  await track(old?.stop());
};
handle('measure', (id, { base, route, clicks }) => measureScreen({ repo: current(id).repo, base, route, clicks: Array.isArray(clicks) ? clicks : [] }));
handle('apps', async (id) => {
  const target = current(id);
  const [api, auth] = hostOf(target.repo);
  const [apps, previews] = await Promise.all([findApps(target), target.local ? [] : api.fetchPreviews(target, auth).catch(() => [])]);
  return { apps, previews, fork: !!target.headRepo && target.headRepo.toLowerCase() !== target.repo.toLowerCase() };
});
handle('appState', () => preview?.state ?? null);
handle('startApp', async (id, cwd, options) => {
  const target = current(id);
  const command = text(options?.command);
  const found = (await findApps(target)).find((a) => a.cwd === cwd);
  if (!found) throw new Error(tr('Este app não existe nesta versão.'));
  await stopPreview();
  const state: AppState = { id, sha: target.sha, phase: 'copying', url: null, log: '' };
  let timer: NodeJS.Timeout | undefined;
  const on = ({ phase, url, text: more }: News) => {
    if (phase) state.phase = phase;
    if (url) state.url = url;
    if (more) state.log = (state.log + more).slice(-20_000);
    if (phase === 'stopped') state.url = null;
    timer ??= setTimeout(() => {
      timer = undefined;
      if (!preview || preview.state === state) tell('appChanged', state);
    }, 150);
  };
  preview = { state, ...startApp(target, found, { command, env: options.env === true }, on) };
  return state;
});
handle('stopApp', stopPreview);
handle('openScreen', (id, { base, route, clicks, width }) => openScreen({ repo: current(id).repo, base, route, clicks: Array.isArray(clicks) ? clicks : [], width: Number(width) || 0 }));

// ---------- Cenário de uma tela ----------
// Só o motor guarda os comandos: a tela diz qual rodada aprovou, e não o que rodar.
let preps: Promise<Record<string, Prep>> | undefined;
const loadPreps = () => (preps ??= store.readPreps().then((all) => {
  // o app fechou no meio
  for (const p of Object.values(all)) {
    if (p.phase === 'thinking' || p.phase === 'running') Object.assign(p, { phase: 'stopped', error: tr('O Strig foi fechado durante a preparação.') });
    for (const c of p.rounds.flatMap((r) => r.commands)) if (c.state === 'running') Object.assign(c, { state: 'failed', output: '[interrompido]' });
  }
  return all;
}).catch((e) => {
  preps = undefined;
  throw new Error(tr('Não foi possível ler os cenários salvos: {message}', { message: e.message }));
}));
const prepPrefix = ({ repo, number, branch, local }: Target) => `${JSON.stringify([repo.toLowerCase(), number ?? null, branch ?? null, local ?? null])}|`;
let preparing: AbortController | undefined; // um por vez: dois cenários na mesma base se atrapalhariam
async function prepOf(id: string, key: string) {
  const target = current(id), prep = (await loadPreps())[key];
  if (!prep || !key.startsWith(prepPrefix(target))) throw new Error(tr('Este cenário não existe mais.'));
  return { target, prep };
}
const savePrep = async (id: string, prep: Prep) => {
  await store.writePreps({ ...(await loadPreps()) });
  tell('prepChanged', id, prep);
};
// Segue em segundo plano; a tela acompanha pelos avisos.
function prepJob(id: string, prep: Prep, work: (signal: AbortSignal) => Promise<void>) {
  if (preparing) throw new Error(tr('Já há um ambiente sendo preparado.'));
  const mine = (preparing = new AbortController());
  delete prep.error;
  track((async () => {
    try {
      await work(mine.signal);
    } catch (e) {
      Object.assign(prep, { phase: 'stopped', error: mine.signal.aborted ? tr('Você interrompeu a preparação.') : friendlyError(e) });
    } finally {
      preparing = undefined;
    }
    await savePrep(id, prep).catch((e) => console.error('Cenário não salvo:', e.message));
  })());
}
async function prepThink(target: OpenPr, prep: Prep, signal: AbortSignal, reply?: string) {
  if (prep.rounds.length >= MAX_ROUNDS) throw new Error(tr('Foram {MAX_ROUNDS} rodadas sem concluir. Prepare de novo ou diga ao Claude, do zero, que dados usar.', { MAX_ROUNDS }));
  if ((await provider()).useApi) throw new Error(tr('Preparar o ambiente precisa do Claude Code conectado à sua conta, para ler o repositório.'));
  prep.phase = 'thinking';
  await savePrep(target.id, prep);
  const around = await surroundings(target.dir);
  assertLocal(around);
  const copy = await inspectorOf(target.id).api.borrow();
  try {
    const [head, branch] = await Promise.all([git(target.dir, ['rev-parse', 'HEAD']), git(target.dir, ['rev-parse', '--abbrev-ref', 'HEAD'])]);
    const clone = head.trim() === target.sha ? tr('na mesma versão da PR') : tr('em {v0} ({v1}), versão diferente da PR: migrações e código novos podem não estar nele', { v0: branch.trim(), v1: head.slice(0, 7) });
    if (signal.aborted) throw new Error('Cancelado.');
    const { review } = await askClaude(prepTask(target, prep, around, clone, copy.root, reply), prep.model, { signal, onProgress: (_, step) => void (step && !signal.aborted && tell('panelProgress', step)) }, target);
    const round = toRound(review, reply);
    prep.rounds.push(round);
    prep.phase = round.status === 'ready' || round.status === 'blocked' ? round.status : 'waiting';
  } finally {
    await copy.giveBack();
  }
}
// Devolve false se algum falhou; os seguintes não rodam. Salva antes e depois de cada um, para o que foi criado sempre poder ser desfeito.
async function prepExecute(target: OpenPr, prep: Prep, list: PrepCommand[], signal: AbortSignal) {
  const around = await surroundings(target.dir);
  assertLocal(around);
  prep.phase = 'running';
  for (const c of list) {
    c.state = 'running';
    await savePrep(target.id, prep);
    const { ok, output } = await runCommand(c.command, { cwd: target.dir, path: around.path, signal });
    Object.assign(c, { state: ok ? 'ok' : 'failed', output });
    if (signal.aborted) throw new Error('Cancelado.');
    if (!ok) return;
  }
}
handle('preps', async (id) => {
  const prefix = prepPrefix(current(id));
  return Object.values(await loadPreps()).filter((p) => p.key.startsWith(prefix));
});
handle('prepStart', async (id, raw, model) => {
  const target = current(id), screen = cleanScreen(raw), all = await loadPreps();
  const key = `${prepPrefix(target)}${screen.name}|${screen.route}`;
  const prep: Prep = { key, screen, model: String(model), phase: 'thinking', rounds: [], old: all[key] ? toUndo(all[key]).reverse() : [] };
  prepJob(id, prep, async (signal) => {
    all[key] = prep;
    await prepThink(target, prep, signal);
  });
});
handle('prepRun', async (id, key, round) => {
  const { target, prep } = await prepOf(id, key);
  const last = prep.rounds[round];
  if (prep.phase !== 'waiting' || round !== prep.rounds.length - 1) throw new Error(tr('Esta rodada já passou.'));
  if (last.commands.some((c) => c.refused)) throw new Error(tr('Há um comando que o Strig não roda. Peça outro caminho ao Claude.'));
  prepJob(id, prep, async (signal) => {
    await prepExecute(target, prep, last.commands, signal);
    await prepThink(target, prep, signal);
  });
});
handle('prepReply', async (id, key, words) => {
  const { target, prep } = await prepOf(id, key);
  prepJob(id, prep, (signal) => prepThink(target, prep, signal, mask(String(words ?? '').trim().slice(0, 6000)) || undefined));
});
handle('prepUndo', async (id, key) => {
  const { target, prep } = await prepOf(id, key);
  prepJob(id, prep, async (signal) => {
    const around = await surroundings(target.dir);
    assertLocal(around);
    prep.phase = 'running';
    await savePrep(id, prep);
    const failed: string[] = [];
    for (const c of toUndo(prep)) {
      const { ok, output } = await runCommand(c.undo, { cwd: target.dir, path: around.path, signal });
      if (signal.aborted) throw new Error('Cancelado.');
      if (ok) c.state = 'undone';
      else failed.push(`${c.title}: ${output}`);
      await savePrep(id, prep);
    }
    if (failed.length) throw new Error(tr('Nem tudo foi desfeito. {v0}', { v0: failed.join(' ') }));
    prep.phase = 'undone';
  });
});
handle('prepCancel', () => void preparing?.abort());

// ---------- Correção dos apontamentos ----------
let fixing: AbortController | undefined;
const fixes = new Map<string, { id: string; sha: string; tree: string }>();
handle('fixFindings', async (id, list, model, explore) => {
  const target = current(id);
  if (fixing) throw new Error(tr('Já há uma correção sendo preparada.'));
  const text = (v: unknown) => String(v ?? '').slice(0, 20_000), line = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);
  if (!Array.isArray(list) || !list.length) throw new Error(tr('Nenhum apontamento para corrigir.'));
  const findings = list.map((raw) => ({ ...raw, file: text(raw?.file), title: text(raw?.title), detail: text(raw?.detail), suggestion: text(raw?.suggestion), line: line(raw?.line), end: line(raw?.end) }));
  const mine = (fixing = new AbortController());
  const copy = explore && !(await provider()).useApi ? await inspectorOf(id).api.borrow() : undefined;
  try {
    const sources = await readSources(target.dir, target.sha, [...new Set(findings.map((f) => f.file))]);
    const { review, usage } = await askClaude(fixTask(target, findings, sources, copy?.root), String(model), { signal: mine.signal, onProgress: (_, step) => void (step && tell('fixProgress', step)) }, target).catch((e) => {
      throw mine.signal.aborted ? new Error('Cancelado.') : e;
    });
    const built = await buildFix(target.dir, target.sha, review, findings.length);
    const key = createHash('sha256').update(`${target.sha}${built.patch}${Math.random()}`).digest('hex').slice(0, 16);
    if (built.tree) fixes.set(key, { id, sha: target.sha, tree: built.tree });
    return { key, results: built.results, message: built.message, patch: built.patch, canPush: !target.local && !!target.headRepo, branch: target.head, usage };
  } finally {
    fixing = undefined;
    await copy?.giveBack();
  }
});
handle('cancelFix', () => void fixing?.abort());
// Cria o commit sobre a versão da PR que o Claude leu e o envia sem forçar: se a branch andou, o servidor recusa.
handle('pushFix', async (id, key, message) => {
  const target = current(id), fix = fixes.get(String(key));
  if (!fix || fix.id !== id) throw new Error(tr('Esta correção não está mais disponível. Peça de novo.'));
  if (target.local || !target.headRepo) throw new Error(tr('Código local não tem PR para atualizar. Copie o patch.'));
  if (fix.sha !== target.sha) throw new Error(tr('A PR mudou desde que a correção foi feita. Recarregue e peça de novo.'));
  if (typeof message !== 'string' || !message.trim()) throw new Error(tr('Escreva a mensagem do commit.'));
  const sha = await commitFix(target.dir, fix.sha, fix.tree, message.slice(0, 5000));
  await pushCommit(target, target.from ?? target.remote, sha, target.head, gitAuth(target.repo));
  fixes.delete(String(key));
  return { sha };
});

// ---------- Testes ----------
let testing: { state: TestRun; stop: () => Promise<void> } | undefined;
handle('testProjects', (id) => findTests(current(id)));
handle('testRun', () => testing?.state ?? null);
handle('runTests', async (id, cwd, scope, command, env) => {
  const target = current(id);
  if (testing && testing.state.phase !== 'done' && testing.state.phase !== 'stopped') throw new Error(tr('Já há testes rodando. Interrompa antes de rodar outros.'));
  const known = (await findTests(target)).find((p) => p.cwd === cwd);
  if (!known || typeof command !== 'string' || !command.trim()) throw new Error(tr('Projeto ou comando inválido.'));
  const mine = runTests(target, { id, sha: target.sha, cwd, scope: scope === 'pr' ? 'pr' : 'all', command }, env === true, (state) => {
    if (testing === job) job.state = state;
    tell('testsChanged', state);
  });
  const job = { state: { id, sha: target.sha, cwd, scope, command, phase: 'copying', log: '', code: null } as TestRun, stop: mine.stop };
  testing = job;
  return job.state;
});
const stopTests = () => {
  const old = testing;
  testing = undefined; // sem isto, cada pedido para sair esperaria de novo pelos mesmos testes
  return track(old?.stop());
};
handle('stopTests', () => void testing?.stop());

// ---------- Cenários de teste ----------
let finding: AbortController | undefined;
handle('scenarios', (id) => store.readScenarios(current(id)));
handle('findScenarios', async (id, model, explore) => {
  const target = current(id);
  if (finding) throw new Error(tr('Os cenários já estão sendo levantados.'));
  const mine = (finding = new AbortController());
  const copy = explore && !(await provider()).useApi ? await inspectorOf(id).api.borrow() : undefined;
  try {
    const [saved, previous] = await Promise.all([store.loadReview(target), store.readScenarios(target)]);
    const { review, usage } = await askClaude(scenariosTask(target, saved?.review ?? null, previous, copy?.root), String(model), { signal: mine.signal, onProgress: (_, step) => void (step && tell('scenarioProgress', step)) }, target).catch((e) => {
      throw mine.signal.aborted ? new Error('Cancelado.') : e;
    });
    const result = toScenarios(review, target.sha, usage);
    await store.writeScenarios(target, result);
    return result;
  } finally {
    finding = undefined;
    await copy?.giveBack();
  }
});
handle('cancelScenarios', () => void finding?.abort());
handle('prepOpen', async (id, key, { base, width }) => {
  const { target, prep } = await prepOf(id, key);
  const last = prep.rounds.at(-1);
  if (prep.phase !== 'ready' || !last) throw new Error(tr('O cenário ainda não está pronto.'));
  // o usuário e os dados só existem nesta máquina, e a senha não deve ir a outro site
  if (!isLocalPage(base)) throw new Error(tr('O cenário vale para a base desta máquina. Informe em "Onde abrir" um endereço local, como http://localhost:3000.'));
  return openScenario({ repo: target.repo, base, route: last.route, clicks: last.clicks, width: Number(width) || 0, login: last.login });
});

// ---------- Inspeção de código ----------
let inspector: { target: OpenPr; api: Inspector; explained: Map<string, Answer> } | undefined; // um por PR aberta
function closeInspector() {
  const old = inspector;
  inspector = undefined;
  return track(old?.api.close().catch((e) => console.error('Não foi possível apagar a cópia temporária:', e.message)));
}
function inspectorOf(id: string) {
  const target = current(id);
  if (inspector?.target !== target) {
    closeInspector();
    inspector = { target, api: createInspector(target, sources, serversDir()), explained: new Map() };
  }
  return inspector;
}
// Os argumentos vêm da tela; caminhos de fora da PR são conferidos pelo próprio inspetor.
const cleanLoc = ({ path, external, side, line, column, word, start, end, code }: Loc): Loc => {
  if (word !== undefined && !/^[\p{L}\p{N}_$]{1,200}$/u.test(word)) throw new Error(tr('Símbolo inválido.'));
  return { path, external, side, line: Number(line), column: Number(column) || 0, word, start, end, code };
};
handle('inspect', (id, loc) => inspectorOf(id).api.inspect(cleanLoc(loc)));
handle('references', (id, loc) => inspectorOf(id).api.references(cleanLoc(loc)));
handle('readCode', (id, { path, external }) => inspectorOf(id).api.read({ path, external }));
handle('impact', (id) => inspectorOf(id).api.impact());

// Um pedido por vez a partir do painel de código: abrir outro cancela o anterior.
let asking: AbortController | undefined;
// Com `explore`, o Claude Code também pode ler a cópia do repositório.
async function askFromPanel(id: string, key: string, model: string, build: (target: OpenPr, api: Inspector, root?: string) => Task | Promise<Task>, explore?: boolean): Promise<Answer> {
  const { target, api, explained } = inspectorOf(id);
  if (explained.has(key)) return explained.get(key)!;
  asking?.abort();
  const mine = (asking = new AbortController());
  let copy: Awaited<ReturnType<Inspector['borrow']>> | undefined;
  try {
    if (explore && !(await provider()).useApi) copy = await api.borrow();
    const task = await build(target, api, copy?.root);
    if (mine.signal.aborted) throw new Error(tr('Pedido cancelado.'));
    const answer = await askClaude(task, model, { signal: mine.signal, onProgress: (_, step) => void (step && !mine.signal.aborted && tell('panelProgress', step)) }, target).catch((e) => {
      throw mine.signal.aborted ? new Error(tr('Pedido cancelado.')) : e;
    });
    explained.set(key, answer);
    return answer;
  } finally {
    await copy?.giveBack();
  }
}
handle('explain', async (id, loc, model) => {
  const { review, usage } = await askFromPanel(id, JSON.stringify(['explain', cleanLoc(loc), model]), model, (target, api) => explainTask(target, api, cleanLoc(loc)));
  return { ...review, usage };
});
handle('topic', async (id, loc, model) => {
  const at = cleanLoc(loc);
  const { review, usage } = await askFromPanel(id, JSON.stringify(['topic', at, model]), model, async (target, api) => topicTask((await explainTask(target, api, at)).prompt));
  return { ...review, usage };
});
handle('leaks', async (id, loc, topic) => leakedNames(String(topic), `${loc.code ?? ''}\n${await inspectorOf(id).api.read(cleanLoc(loc)) ?? ''}`));
// Recebe só o tema aprovado na tela. Nada do código entra neste pedido.
handle('research', async (id, topic, model) => {
  if (typeof topic !== 'string' || !topic.trim()) throw new Error(tr('Escreva o que pesquisar.'));
  if (topic.length > 1000) throw new Error(tr('O tema está longo demais. Resuma em uma ou duas frases.'));
  if ((await provider()).useApi) throw new Error(tr('A pesquisa na web precisa do Claude Code conectado à sua conta.'));
  const { review, usage, searches, links } = await askFromPanel(id, JSON.stringify(['research', topic, model]), model, () => searchTask(topic.trim()));
  return { ...review, usage, searches: searches ?? [], sources: review.sources.filter((x: Json) => links?.has(x.url)) };
});
handle('cancelExplain', () => void asking?.abort());
handle('chat', async (id, turns, model, explore) => {
  const clean = cleanTurns(turns);
  const saved = await store.loadReview(current(id));
  const { review, usage } = await askFromPanel(id, JSON.stringify(['chat', clean, model, explore]), model, (target, _api, root) => chatTask(target, saved?.review, clean, root), explore);
  return { ...review, usage };
});
handle('chatComment', async (id, turns, model) => {
  const clean = cleanTurns(turns);
  if (!clean.some((t) => t.answer)) throw new Error(tr('Converse com o Claude antes de gerar o comentário.'));
  const { review, usage } = await askFromPanel(id, JSON.stringify(['comment', clean, model]), model, (target) => commentTask(target, clean));
  return { ...review, usage };
});
handle('history', async (id, loc) => {
  const target = current(id);
  const { path, side, start = 0, end = 0 } = cleanLoc({ ...loc, start: loc.start ?? loc.line, end: loc.end ?? loc.line });
  if (typeof path !== 'string' || !(start > 0) || !(end >= start)) throw new Error(tr('Trecho inválido.'));
  const file = target.files.find((f) => f.path === path);
  const old = side === 'LEFT';
  const commits = await blame(target.dir, old ? target.mergeBase : target.sha, old ? (file?.previous ?? path) : path, Number(start), Number(end));
  return commits.map((c) => ({ ...c, inPr: target.commits.some((x) => x.sha === c.sha), url: target.local && (c.sha === target.sha || target.commits.some((x) => x.sha === c.sha)) ? null : commitUrl(target.repo, c.sha) }));
});

// ---------- Preferências ----------
const THEMES: Theme[] = ['system', 'light', 'dark'];
const prefs: Prefs = { theme: 'system' };
const prefsFile = () => join(app.getPath('userData'), 'prefs.json');
const loadPrefs = async () => {
  Object.assign(prefs, JSON.parse(await readFile(prefsFile(), 'utf8').catch(() => '{}')));
  nativeTheme.themeSource = THEMES.includes(prefs.theme) ? prefs.theme : 'system';
};
handle('getPrefs', () => prefs);
handle('setPrefs', async (values) => {
  if (values.theme !== undefined) {
    if (!THEMES.includes(values.theme)) throw new Error(tr('Tema inválido.'));
    nativeTheme.themeSource = prefs.theme = values.theme;
  }
  const relaunch = values.lang !== undefined && values.lang !== lang();
  if (values.lang !== undefined) {
    if (!LANGS.includes(values.lang)) throw new Error(tr('Idioma inválido.'));
    prefs.lang = values.lang;
  }
  await writeFile(prefsFile(), JSON.stringify(prefs, null, 2));
  // os textos já montados ficam no idioma antigo: reinicia. O fechamento da janela ainda pergunta pelo que não foi salvo.
  if (relaunch) setImmediate(() => { app.relaunch(); app.quit(); });
  return prefs;
});

// ---------- Fontes de servidores de linguagem ----------
let sources = mergeSources();
const sourcesFile = () => join(app.getPath('userData'), 'servers.json');
const serversDir = () => join(app.getPath('userData'), 'servers');
const loadSources = async () => {
  sources = mergeSources(JSON.parse(await readFile(sourcesFile(), 'utf8').catch(() => '{}')));
};
// listas simples em uma linha só, para o editor caber na tela
const pretty = (list: unknown) => JSON.stringify(list, null, 2).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, items) => `[${items.replace(/,\n\s+/g, ', ')}]`);
const sourceInfo = async () => ({ ...(await serverStatus(sources, serversDir())), text: pretty(sources), defaults: pretty(mergeSources()) });
const sourceNamed = (name: string): Source => sources.find((s) => s.name === name) ?? (() => {
  throw new Error(tr('Esta fonte não está mais na lista.'));
})();
const parseSources = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch (e) {
    throw new Error(tr('O texto não é um JSON válido: {message}', { message: (e as Error).message }));
  }
};
handle('getSources', sourceInfo);
handle('saveSources', async (value) => {
  const list = checkSources(parseSources(value));
  await writeFile(sourcesFile(), JSON.stringify(diffSources(list), null, 2), { mode: 0o600 });
  sources = list;
  closeInspector();
  return sourceInfo();
});
// Só devolve a lista combinada: ela vai para o editor, e nada vale antes de a pessoa revisar e salvar.
handle('importSources', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, { title: tr('Importar fontes de servidores'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (canceled) return null;
  const found = checkSources(parseSources(await readFile(filePaths[0], 'utf8')));
  const names = new Set(found.map((s) => s.name));
  return { names: [...names], text: pretty([...found, ...sources.filter((s) => !names.has(s.name))]) };
});
handle('installServer', async (name) => {
  await install(sourceNamed(name), serversDir());
  closeInspector();
  return sourceInfo();
});
handle('uninstallServer', async (name) => {
  closeInspector();
  await uninstall(sourceNamed(name), serversDir());
  return sourceInfo();
});

// Usa o seletor de pastas GTK direto. Em sessões sem DISPLAY no systemd (bspwm, i3 via startx), o
// portal falha e o Electron informa isso como cancelamento, então o botão parece não fazer nada.
if (process.platform === 'linux') app.commandLine.appendSwitch('xdg-portal-required-version', '999');

app.whenReady().then(async () => {
  await loadPrefs().catch((e) => console.error('Preferências ilegíveis:', e.message));
  await loadSources().catch((e) => console.error('Fontes de servidores ilegíveis:', e.message));
  await loadSecrets();
  cleanOldCopies().catch(() => {});
  store.packOld();
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    icon,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15181b' : '#ffffff',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') },
  });
  win.on('closed', () => {
    win = undefined;
    running?.abort();
    closeScreen();
    for (const c of compacting.values()) c.abort();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // em desenvolvimento, o electron-vite serve a tela e informa o endereço
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
});
app.on('window-all-closed', () => app.quit());
// Apaga a cópia do código antes de sair.
app.on('will-quit', (e) => {
  closeInspector();
  stopPreview();
  stopTests();
  preparing?.abort();
  track(dropCopies());
  if (!cleaning.size) return;
  e.preventDefault();
  // setImmediate: dentro deste evento, o Electron ignora um novo pedido para sair e o processo ficaria vivo sem janela
  Promise.all(cleaning).then(() => setImmediate(() => app.quit()));
});
