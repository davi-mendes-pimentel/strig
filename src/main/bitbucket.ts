// Bitbucket Cloud, com as mesmas funções do github.ts. `auth` é { user: e-mail da conta, token: token de API }.
import { checkReview } from './pr.ts';
import { parsePrUrl, place } from '../shared/repo.ts';
import type { Check, Checks, Comment, Discussion, MergeInfo, MergeOptions, PrItem, Verdict, ReviewInput, InlineComment, Thread, Target } from '../shared/types.ts';
import type { Basic, Failure, Json, Meta, PrRef } from './types.ts';
import { tr } from '../shared/i18n.ts';

type Auth = Basic | undefined;
type Answer = { method?: string; body?: Json; as?: (res: Response) => Json };

const API = 'https://api.bitbucket.org/2.0';

// path: caminho da API ou a URL `next` de uma página. `as` diz como ler a resposta.
async function call(path: string, auth: Auth, { method = 'GET', body, as = (res) => res.json() }: Answer = {}): Promise<Json> {
  const url = path.startsWith('/') ? API + path : path;
  if (!url.startsWith(`${API}/`)) throw new Error(tr('O Bitbucket devolveu um endereço inesperado.')); // a credencial não sai para outro servidor
  const res = await fetch(url, {
    method,
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
    headers: {
      Accept: '*/*', // o log é texto: pedir só JSON dá erro 406
      ...(body && { 'Content-Type': 'application/json' }),
      ...(auth && { Authorization: `Basic ${Buffer.from(`${auth.user}:${auth.token}`).toString('base64')}` }),
    },
  });
  if (res.ok) return as(res);
  const { error }: Json = await res.json().catch(() => ({}));
  const message = error?.message ?? '';
  const fail = (text: string) => Object.assign(new Error(text), { status: res.status });
  if (res.status === 401) throw fail(tr('O Bitbucket recusou o e-mail ou o token. Confira-os em Configurações; o token pode ter vencido.'));
  if (res.status === 403) throw fail(tr('O Bitbucket não permitiu a operação. Confira as permissões do token em Configurações. {message}', { message }).trim());
  if (res.status === 404) throw fail(tr('Não encontrado no Bitbucket. Se o repositório for privado, a conta e o token precisam ter acesso a ele.'));
  if (res.status === 429) throw fail(tr('Limite de requisições do Bitbucket atingido. Aguarde e tente novamente.'));
  const details = Object.values(error?.fields ?? {}).flat().join('; ');
  throw fail(`Bitbucket respondeu ${res.status}: ${message}${details ? ` (${details})` : ''}`);
}

async function getAll(path: string, auth: Auth, maxPages = Infinity) {
  const items: Json[] = [];
  for (let next = path, page = 0; next && page < maxPages; page++) {
    const batch = await call(next, auth);
    items.push(...batch.values);
    next = batch.next;
  }
  return items;
}

const root = (repo: string) => `/repositories/${place(repo).path}`;
const prRoot = ({ repo, number }: Target) => `${root(repo)}/pullrequests/${Number(number)}`;
const enc = encodeURIComponent;
const login = (user: Json) => user?.nickname ?? user?.display_name ?? 'desconhecido';

// Guarda respostas que não mudam; uma falha não fica guardada.
const remember = <T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> => {
  if (!cache.has(key)) cache.set(key, load().catch((e) => {
    cache.delete(key);
    throw e;
  }));
  return cache.get(key)!;
};
const users = new Map<string, Promise<Json>>();
const me = (auth: Basic) => remember(users, `${auth.user}\n${auth.token}`, () => call('/user', auth));

// A PR traz só o começo do hash; o git precisa dele inteiro.
const hashes = new Map<string, Promise<string>>();
const fullHash = (repo: string, hash: string, auth: Auth, fork?: string) => remember(hashes, hash, async () => {
  const read = async (path: string): Promise<string> => (await call(`/repositories/${path}/commit/${enc(hash)}?fields=hash`, auth)).hash;
  const { path } = place(repo);
  return read(path).catch((e) => {
    if (!fork || fork === path) throw e;
    return read(fork);
  });
});

const ITEM = ['id', 'title', 'draft', 'updated_on', 'author.nickname', 'author.display_name', 'author.uuid', 'links.html.href', 'source.commit.hash'].map((f) => `values.${f}`).join(',');
const MINE = ',values.participants.state,values.participants.user.uuid';
const VERDICT: Record<string, Verdict> = { approved: 'approved', changes_requested: 'changes' };
// O Bitbucket não diz em que commit a revisão foi feita.
export function toItem(p: Json, uuid?: string): PrItem {
  const { repo, number } = parsePrUrl(p.links.html.href);
  const state = uuid && p.participants?.find((x: Json) => x.user?.uuid === uuid)?.state;
  return { url: p.links.html.href, repo, number, title: p.title, author: login(p.author), draft: !!p.draft, updated: p.updated_on, sha: p.source?.commit?.hash, ...(uuid && { verdict: VERDICT[state] ?? null, own: p.author?.uuid === uuid }) };
}

// O Bitbucket não tem uma busca de "aguardando minha revisão" em todos os repositórios: é preciso perguntar a cada um.
// ponytail: só nos 30 com atividade mais recente; cada consulta conta no limite por hora da API
const REVIEW_REPOS = 30;

export async function fetchHome(auth: Auth) {
  if (!auth) throw new Error(tr('Informe o e-mail e o token do Bitbucket em Configurações.'));
  const notes: string[] = [];
  // um workspace pode exigir outro tipo de login; os demais continuam aparecendo
  const each = async <T>(list: T[], what: string, load: (item: T) => Promise<Json[]>): Promise<Json[]> => {
    const done = await Promise.allSettled(list.map(load));
    const failed = done.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length && failed.length === done.length) throw failed[0].reason;
    if (failed.length) notes.push(tr('{what}: {length} de {length2} não responderam. {message}', { what, length: failed.length, length2: list.length, message: failed[0].reason.message }));
    return done.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  };
  const [{ uuid }, access] = await Promise.all([me(auth), getAll('/user/workspaces?pagelen=100', auth)]);
  const spaces = access.map((a): string => a.workspace.slug);
  const [mine, found] = await Promise.all([
    each(spaces, tr('PRs por workspace'), (s) => getAll(`/workspaces/${enc(s)}/pullrequests/${enc(uuid)}?state=OPEN&pagelen=50&fields=next,${ITEM}`, auth)),
    each(spaces, tr('Repositórios por workspace'), (s) => getAll(`/repositories/${enc(s)}?role=member&sort=-updated_on&pagelen=100&fields=next,values.full_name,values.is_private,values.mainbranch.name,values.language,values.updated_on`, auth)),
  ]);
  const newest = (key: string) => (a: Json, b: Json) => String(b[key]).localeCompare(String(a[key]));
  const repos = found.sort(newest('updated_on'));
  const q = enc(`state="OPEN" AND reviewers.uuid="${uuid}"`);
  const asked = await each(repos.slice(0, REVIEW_REPOS), tr('PRs para revisar, por repositório'), (r) => getAll(`/repositories/${r.full_name}/pullrequests?q=${q}&pagelen=50&fields=next,${ITEM}${MINE}`, auth));
  if (repos.length > REVIEW_REPOS) notes.push(tr('"Aguardando sua revisão" olha os {REVIEW_REPOS} repositórios com atividade mais recente, de {length}.', { REVIEW_REPOS, length: repos.length }));
  // quem já aprovou ou pediu mudanças continua na lista de revisores; aqui só interessa o que falta
  const decided = (p: Json) => p.participants?.some((x: Json) => x.user?.uuid === uuid && x.state);
  const group = (list: Json[]) => ({ total: list.length, items: list.map((p) => toItem(p, uuid)).sort(newest('updated')) });
  return {
    toReview: group(asked.filter((p) => !decided(p))), done: group(asked.filter(decided)), mine: group(mine), notes,
    repos: repos.map((r) => ({ name: `bitbucket:${r.full_name}`, url: place(`bitbucket:${r.full_name}`).url, private: r.is_private, defaultBranch: r.mainbranch?.name, language: r.language, pushed: r.updated_on })),
  };
}

export async function fetchRepoPrs(repo: string, auth: Auth) {
  const [{ uuid }, list] = await Promise.all([auth ? me(auth) : { uuid: undefined }, getAll(`${root(repo)}/pullrequests?state=OPEN&sort=-updated_on&pagelen=50&fields=next,${ITEM}${MINE}`, auth)]);
  return list.map((p) => toItem(p, uuid));
}

const STATES: Record<string, string> = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed', SUPERSEDED: 'closed' };
export async function fetchPrMeta(pr: Target, auth: Auth): Promise<Meta> {
  const p = await call(prRoot(pr), auth);
  if (!p.source.commit || !p.destination.commit) throw new Error(tr('A branch desta PR não existe mais no Bitbucket.'));
  const own = place(pr.repo).path;
  const from = p.source.repository?.full_name ?? own;
  const [base, head] = await Promise.all([fullHash(pr.repo, p.destination.commit.hash, auth), fullHash(pr.repo, p.source.commit.hash, auth, from)]);
  return {
    title: p.title,
    body: p.description ?? p.summary?.raw,
    user: { login: login(p.author) },
    draft: !!p.draft,
    state: STATES[p.state],
    base: { ref: p.destination.branch.name, sha: base },
    // o commit de um fork pode não estar no repositório de destino
    head: { ref: p.source.branch.name, sha: head, repo: p.source.repository?.full_name ?? null, ...(from !== own && { from: `${place(`bitbucket:${from}`).url}.git` }) },
  };
}

const branchPath = (name: string) => name.split('/').map(enc).join('/');
export async function fetchBranchMeta({ repo, branch = '' }: Target, auth: Auth): Promise<Meta> {
  const read = (name: string) => call(`${root(repo)}/refs/branches/${branchPath(name)}?fields=target.hash,target.author.raw,target.author.user.display_name`, auth);
  const { mainbranch } = await call(`${root(repo)}?fields=mainbranch.name`, auth);
  const [base, head] = await Promise.all([read(mainbranch.name), read(branch).catch((e) => {
    throw e.status === 404 ? new Error(tr('A branch {branch} não existe mais no Bitbucket.', { branch })) : e;
  })]);
  return {
    title: branch,
    user: { login: head.target.author?.user?.display_name ?? head.target.author?.raw?.replace(/\s*<.*/, '') },
    base: { ref: mainbranch.name, sha: base.target.hash },
    head: { ref: branch, sha: head.target.hash, repo: place(repo).path },
  };
}

// ponytail: as 100 branches com commits mais recentes; paginar se fizer falta
export async function fetchBranches(repo: string, auth: Auth) {
  const [{ mainbranch }, { size, values }] = await Promise.all([
    call(`${root(repo)}?fields=mainbranch.name`, auth),
    call(`${root(repo)}/refs/branches?sort=-target.date&pagelen=100&fields=size,values.name`, auth),
  ]);
  const main = mainbranch?.name;
  return { total: size ?? values.length, main, items: values.map((b: Json) => b.name).filter((b: string) => b !== main) };
}

// ---------- Conversa ----------
const toComment = (c: Json): Comment => ({ id: c.id, html: c.deleted ? tr('<p><em>Comentário excluído.</em></p>') : c.content.html, date: c.created_on, url: c.links?.html?.href, author: login(c.user) });

// Os comentários vêm em uma lista só; as respostas apontam para o comentário anterior.
export function toThreads(comments: Json[]) {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const first = (c: Json) => {
    const seen = new Set<unknown>();
    while (byId.has(c.parent?.id) && !seen.has(c.id)) seen.add(c.id), (c = byId.get(c.parent.id));
    return c;
  };
  const groups = new Map<Json, Json[]>();
  for (const c of comments.filter((x) => !x.pending).sort((a, b) => a.created_on.localeCompare(b.created_on))) {
    const top = first(c);
    groups.set(top, [...(groups.get(top) ?? []), c]);
  }
  const threads: Thread[] = [], talk: Comment[] = [];
  for (const [top, list] of groups) {
    if (list.every((c) => c.deleted)) continue;
    if (!top.inline) {
      talk.push(...list.filter((c) => !c.deleted).map(toComment));
      continue;
    }
    const { path, from, to, start_from: startFrom, start_to: startTo, outdated } = top.inline;
    const right = to != null || from == null;
    threads.push({ id: top.id, resolved: !!top.resolution, outdated: !!outdated, path, line: (outdated ? null : right ? to : from) ?? null, start: (right ? startTo : startFrom) ?? null, side: right ? 'RIGHT' : 'LEFT', comments: list.map(toComment) });
  }
  return { threads, talk };
}

const ROLLUP: Record<string, string> = { FAILED: 'FAILURE', STOPPED: 'FAILURE', INPROGRESS: 'PENDING', SUCCESSFUL: 'SUCCESS' };
// Uma nova execução cria outro registro com a mesma chave: vale a última.
export const latestStatuses = (list: Json[]): Json[] => [...new Map([...list].sort((a, b) => a.updated_on.localeCompare(b.updated_on)).map((s) => [s.key, s])).values()];
const fetchStatuses = async (pr: PrRef, auth: Auth) => latestStatuses(await getAll(`${prRoot(pr)}/statuses?pagelen=100`, auth));

export async function fetchDiscussion(pr: PrRef, auth: Auth): Promise<Discussion> {
  const [p, comments, activity, user, statuses] = await Promise.all([
    call(prRoot(pr), auth),
    getAll(`${prRoot(pr)}/comments?pagelen=100`, auth),
    // ponytail: os 300 eventos mais recentes; além disso só se perdem aprovações antigas
    getAll(`${prRoot(pr)}/activity?pagelen=50`, auth, 6),
    auth ? me(auth) : null,
    fetchStatuses(pr, auth).catch(() => []), // os checks são só um selo aqui
  ]);
  const { threads, talk } = toThreads(comments);
  const votes: Json[] = activity.flatMap((a) => [a.approval && { ...a.approval, state: 'APPROVED' }, a.changes_requested && { ...a.changes_requested, state: 'CHANGES_REQUESTED' }].filter(Boolean));

  // O Bitbucket não diz qual versão cada pessoa revisou: é a última enviada antes do voto ou comentário dela.
  const isMe = (u: Json) => !!user && u?.uuid === user.uuid;
  const seen = [...votes.filter((v) => isMe(v.user)).map((v) => v.date), ...comments.filter((c) => isMe(c.user) && !c.parent && !c.deleted && !c.pending).map((c) => c.created_on)].sort().at(-1);
  const version = seen && activity.map((a) => a.update).filter((u) => u?.source?.commit && u.date <= seen).sort((a, b) => b.date.localeCompare(a.date))[0];
  const sha = version && (await fullHash(pr.repo, version.source.commit.hash, auth, p.source.repository?.full_name).catch(() => null));

  const states = (p.participants ?? []).map((x: Json) => x.state);
  const results = new Set(statuses.map((s) => ROLLUP[s.state]));
  return {
    html: p.summary?.html ?? '',
    created: p.created_on,
    isAuthor: isMe(p.author),
    decision: states.includes('changes_requested') ? 'CHANGES_REQUESTED' : states.includes('approved') ? 'APPROVED' : p.reviewers?.length ? 'REVIEW_REQUIRED' : null,
    lastReview: sha ? { sha, date: seen } : null,
    checks: ['FAILURE', 'PENDING', 'SUCCESS'].find((r) => results.has(r)) ?? null,
    hidden: 0,
    timeline: [...talk, ...votes.map((v) => ({ id: `${v.state}-${v.date}`, html: '', date: v.date, url: null, author: login(v.user), state: v.state }))].sort((a, b) => a.date.localeCompare(b.date)),
    threads,
  };
}

// No Bitbucket, um comentário ou um merge valem para a versão atual da PR, e não para a que foi revisada.
async function sameVersion(pr: PrRef, auth: Auth, why: string) {
  const { source } = await call(`${prRoot(pr)}?fields=source.commit.hash`, auth);
  if (!source.commit || !pr.sha.startsWith(source.commit.hash)) throw new Error(tr('A PR recebeu commits novos. Recarregue-a {why}.', { why }));
}

export function toInlineComment({ path, side, line, start, body }: InlineComment) {
  const [to, startTo] = side === 'LEFT' ? ['from', 'start_from'] : ['to', 'start_to'];
  return { content: { raw: body }, inline: { path, [to]: line, ...(start && start < line && { [startTo]: start }) } };
}

// O Bitbucket não envia a revisão de uma vez: são vários pedidos. Se um falhar no meio, devolve o que já foi,
// para a tela guardar só o resto e não publicar nada em dobro: { sent: quantos comentários, body: foi?, error }
export async function submitReview(pr: PrRef, review: ReviewInput, auth: Auth) {
  checkReview(review);
  await sameVersion(pr, auth, tr('e confira seus comentários antes de enviar'));
  const post = (path: string, body?: Json) => call(`${prRoot(pr)}/${path}`, auth, { method: 'POST', body, as: () => null });
  const done = { sent: 0, body: false };
  try {
    for (const c of review.comments) {
      await post('comments', toInlineComment(c));
      done.sent++;
    }
    if (review.body.trim()) {
      await post('comments', { content: { raw: review.body } });
      done.body = true;
    }
    if (review.event !== 'COMMENT') await post(review.event === 'APPROVE' ? 'approve' : 'request-changes');
    return done;
  } catch (e) {
    if (!done.sent && !done.body) throw e;
    return { ...done, error: e };
  }
}
export const postComment = (pr: PrRef, body: string, auth: Auth) => call(`${prRoot(pr)}/comments`, auth, { method: 'POST', body: { content: { raw: body } } });
export const postReply = (pr: PrRef, commentId: number | string, body: string, auth: Auth) => call(`${prRoot(pr)}/comments`, auth, { method: 'POST', body: { content: { raw: body }, parent: { id: Number(commentId) } } });
export const setResolved = (pr: PrRef, threadId: number | string, resolved: boolean, auth: Auth) => call(`${prRoot(pr)}/comments/${Number(threadId)}/resolve`, auth, { method: resolved ? 'POST' : 'DELETE', as: () => null });

// ---------- Checks ----------
const https = (url?: string | null) => (url && /^https:\/\//.test(url) ? url : null);
const RESULT: Record<string, Check['result']> = { FAILURE: 'bad', PENDING: 'pending', SUCCESS: 'ok' };
export const toCheck = (s: Json): Check => ({ job: null, name: s.name || s.key, result: RESULT[ROLLUP[s.state]] ?? 'pending', skipped: false, text: s.description ?? '', url: https(s.url), notes: [] });
// Cada etapa do Pipelines tem seu próprio log.
export function toStep(step: Json, i: number, pipeline: string, status: Json): Check {
  const end = step.state?.result?.name;
  return {
    job: `${pipeline}/${step.uuid}`,
    name: `${status.name || status.key} / ${step.name ?? `etapa ${i + 1}`}`,
    result: !end ? 'pending' : ['SUCCESSFUL', 'NOT_RUN'].includes(end) ? 'ok' : 'bad',
    skipped: end === 'NOT_RUN',
    text: step.state?.result?.error?.message ?? '',
    url: https(status.url),
    notes: [],
  };
}
export async function fetchChecks(pr: PrRef, auth: Auth): Promise<Checks> {
  const statuses = await fetchStatuses(pr, auth);
  const pipelines = `${root(pr.repo)}/pipelines`;
  const items = await Promise.all(statuses.map(async (s) => {
    const number = /^https:\/\/bitbucket\.org\/.+\/pipelines\/(?:results\/|home#!\/results\/)(\d+)/.exec(s.url ?? '')?.[1];
    if (!number) return [toCheck(s)];
    try {
      const [{ uuid }, steps] = await Promise.all([call(`${pipelines}/${number}?fields=uuid`, auth), getAll(`${pipelines}/${number}/steps?pagelen=100`, auth)]);
      return steps.length ? steps.map((step, i) => toStep(step, i, uuid, s)) : [toCheck(s)];
    } catch {
      return [toCheck(s)]; // sem a permissão de Pipelines, resta o resultado geral
    }
  }));
  const order = { bad: 0, pending: 1, ok: 2 };
  const list = items.flat().sort((a, b) => order[a.result] - order[b.result]);
  return { sha: statuses.find((s) => s.commit?.hash)?.commit.hash, total: list.length, items: list };
}

export async function fetchJobLog(pr: PrRef, job: number | string, auth: Auth) {
  const [, pipeline, step] = /^(\{[\w-]+\})\/(\{[\w-]+\})$/.exec(String(job)) ?? [];
  if (!step) throw new Error(tr('Etapa inválida.'));
  return call(`${root(pr.repo)}/pipelines/${enc(pipeline)}/steps/${enc(step)}/log`, auth, { as: (res) => res.text() }).catch((e) => {
    throw [403, 404].includes(e.status) ? new Error(tr('O log não está disponível. Ele pode ter expirado, a etapa pode não ter começado, ou falta ao token a permissão read:pipeline:bitbucket.')) : e;
  });
}

// ---------- Merge ----------
const KINDS: Record<string, string> = {
  minimum_approvals: tr('aprovações suficientes'), minimum_default_reviewer_approvals: tr('aprovação dos revisores padrão'), minimum_successful_builds: tr('builds com sucesso'), resolved_tasks: 'tarefas resolvidas',
  no_changes_requested: tr('nenhum pedido de mudança'), comments_resolved: 'conversas resolvidas',
};
const explain = (c: Json) => c.type === 'current_user_permission_check' ? tr('Sua conta não pode mesclar neste repositório.')
  : c.type === 'git_mergeability_check' ? (c.reason === 'conflicts' ? tr('Há conflitos com a branch de destino.') : tr('O git não consegue mesclar esta PR.'))
    : c.type === 'merge_queue_check' ? tr('A fila de merge não está aceitando esta PR.')
      : tr('Regra do repositório não atendida: {v0}.{v1}', { v0: KINDS[c.check?.kind] ?? c.check?.name ?? c.check?.kind ?? c.type, v1: c.message ? ` ${c.message}` : '' });

export async function fetchMergeInfo(pr: PrRef, auth: Auth): Promise<MergeInfo> {
  const [p, checks]: [Json, Json[]] = await Promise.all([
    call(`${prRoot(pr)}?fields=%2Bdestination.branch.merge_strategies,%2Bdestination.branch.default_merge_strategy`, auth),
    call(`${prRoot(pr)}/mergeability/checks`, auth).then((r) => r.values, (e) => [{ type: 'unknown', note: tr('Não foi possível conferir as regras do repositório: {message}', { message: e.message }) }]),
  ]);
  const { merge_strategies: allowed, default_merge_strategy: preferred } = p.destination.branch;
  const methods = allowed?.length ? allowed : ['merge_commit', 'squash', 'fast_forward'];
  const blocking = checks.filter((c) => c.blocking);
  const blocked = p.state !== 'OPEN' ? tr('A PR não está mais aberta.')
    : p.draft ? tr('A PR ainda é um rascunho.')
      : !p.source.commit || !pr.sha.startsWith(p.source.commit.hash) ? tr('A PR recebeu commits novos. Recarregue-a e revise-os antes de mesclar.')
        : blocking.length ? blocking.map(explain).join(' ') : null;
  return {
    blocked, methods, method: methods.includes(preferred) ? preferred : methods[0], state: null,
    decision: p.participants?.some((x: Json) => x.state === 'changes_requested') ? 'CHANGES_REQUESTED' : null,
    notes: checks.filter((c) => !c.blocking && (c.note || c.status === 'FAILED')).map((c) => c.note ?? explain(c)),
  };
}

const STRATEGIES = ['merge_commit', 'squash', 'fast_forward', 'squash_fast_forward', 'rebase_fast_forward', 'rebase_merge'];
export function toMergePayload({ method, title, message }: MergeOptions) {
  if (!STRATEGIES.includes(method)) throw new Error(tr('Método de merge inválido.'));
  // sem close_source_branch, valeria a escolha de quem abriu a PR, e a tela promete não apagar a branch
  return { type: 'pullrequest_merge_parameters', merge_strategy: method, close_source_branch: false, ...(title?.trim() && { message: [title.trim(), message?.trim()].filter(Boolean).join('\n\n') }) };
}
export async function mergePr(pr: PrRef, options: MergeOptions, auth: Auth) {
  const body = toMergePayload(options);
  // ponytail: conferido logo antes do merge, porque a API não aceita o commit esperado como o GitHub; resta uma janela de instantes
  await sameVersion(pr, auth, tr('e revise-os antes de mesclar'));
  try {
    return await call(`${prRoot(pr)}/merge`, auth, { method: 'POST', body, as: (res) => ({ queued: res.status === 202 }) });
  } catch (error) {
    const e = error as Failure;
    throw e.status === 555 || e.name === 'TimeoutError' ? new Error(tr('O Bitbucket demorou demais e o merge pode ter sido feito mesmo assim. Confira a PR no Bitbucket antes de tentar de novo.')) : e;
  }
}

// O Bitbucket não informa o endereço publicado de cada commit.
export const fetchPreviews = async () => [];
