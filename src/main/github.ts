import { checkReview } from './pr.ts';
import { parsePrUrl, place } from '../shared/repo.ts';
import type { Check, Comment, Discussion, MergeInfo, MergeOptions, PrItem, Verdict, Preview, ReviewInput, Thread } from '../shared/types.ts';
import type { Json, Meta, PrRef } from './types.ts';
import { tr } from '../shared/i18n.ts';

const API = 'https://api.github.com';

async function get(path: string, token?: string, body?: Json, { method = 'POST', as = 'json' as 'json' | 'text' } = {}): Promise<Json> {
  const res = await fetch(API + path, {
    ...(body && { method, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  if (res.ok) return res[as]();
  const { message = '', errors }: Json = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('GitHub recusou o token. Confira-o em Configurações.');
  if (res.status === 404) throw new Error(tr('Não encontrado no GitHub. Se o repositório for privado, o token precisa ter acesso de leitura a ele.'));
  if (res.headers.get('x-ratelimit-remaining') === '0') throw new Error(tr('Limite de requisições do GitHub atingido. Configure um token ou aguarde.'));
  if (res.status === 403 && body) throw new Error(tr('O GitHub não permitiu a operação. O token precisa de escrita em "Pull requests" e, para mesclar, em "Contents" (ou do escopo "repo"). {message}', { message }));
  const details = errors?.map((e: Json) => e.message ?? e).join('; ');
  throw new Error(`GitHub respondeu ${res.status}: ${message}${details ? ` (${details})` : ''}`);
}

async function graphql(query: string, variables: Json, token: string | undefined) {
  if (!token) throw new Error(tr('Informe o token do GitHub em Configurações.'));
  const { data, errors } = await get('/graphql', token, { query, variables });
  // Um campo sem permissão vira null com erro; só é fatal se nada veio.
  if (errors?.length && !Object.values(data ?? {}).some(Boolean)) throw new Error(tr('GitHub: {v0}', { v0: errors.map((e: Json) => e.message).join('; ') }));
  return data;
}

async function getAll(path: string, token: string | undefined) {
  const items: Json[] = [];
  for (let page = 1; ; page++) {
    const batch = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token);
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

const VERDICT: Record<string, Verdict> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented' };
export function toItem(p: Json): PrItem {
  const { repo, number } = parsePrUrl(p.html_url);
  return { url: p.html_url, repo, number, title: p.title, author: p.user?.login ?? 'desconhecido', draft: !!p.draft, updated: p.updated_at, sha: p.head?.sha };
}

const PR_FIELDS = 'url title isDraft updatedAt headRefOid author { login } viewerDidAuthor viewerLatestReview { state commit { oid } }';
const fromGraph = (p: Json): PrItem => ({
  ...toItem({ html_url: p.url, title: p.title, user: p.author, draft: p.isDraft, updated_at: p.updatedAt, head: { sha: p.headRefOid } }),
  verdict: VERDICT[p.viewerLatestReview?.state] ?? null, verdictSha: p.viewerLatestReview?.commit?.oid, own: !!p.viewerDidAuthor,
});
// ponytail: mostra as 100 PRs mais recentes de cada grupo; paginar se alguém passar disso
async function searchPrs(qualifier: string, token: string | undefined) {
  const q = `is:pr is:open archived:false sort:updated-desc ${qualifier}`;
  const { search } = await graphql(`query($q: String!) { search(type: ISSUE, query: $q, first: 100) { issueCount nodes { ... on PullRequest { ${PR_FIELDS} } } } }`, { q }, token);
  return { total: search.issueCount, items: search.nodes.filter((p: Json) => p?.url).map(fromGraph) };
}

export async function fetchHome(token?: string) {
  if (!token) throw new Error(tr('Informe o token do GitHub em Configurações.'));
  const [toReview, done, mine, repos] = await Promise.all([
    searchPrs('review-requested:@me', token),
    searchPrs('reviewed-by:@me -author:@me', token),
    searchPrs('author:@me', token),
    getAll('/user/repos?sort=pushed', token),
  ]);
  // pedida de novo depois da sua revisão, a PR fica só em "aguardando"
  const again = new Set(toReview.items.map((p: PrItem) => p.url)), rest = done.items.filter((p: PrItem) => !again.has(p.url));
  return { toReview, done: { total: done.total - (done.items.length - rest.length), items: rest }, mine, repos: repos.map((r) => ({ name: r.full_name, url: r.html_url, private: r.private, defaultBranch: r.default_branch, language: r.language, pushed: r.pushed_at })) };
}

// ponytail: as 100 PRs abertas atualizadas mais recentemente; paginar se fizer falta
export async function fetchRepoPrs(name: string, token?: string) {
  const [owner, repo] = name.split('/');
  const { repository: r } = await graphql(`query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { pullRequests(states: OPEN, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${PR_FIELDS} } } } }`, { owner, repo }, token);
  return (r?.pullRequests.nodes ?? []).map(fromGraph);
}

// Só os metadados: diff e código vêm do clone local.
// head.repo: "dono/repo" de onde a branch veio, ou null se o fork foi apagado; head.from: a URL dele, se for outro repositório
export async function fetchPrMeta({ repo, number }: Pick<PrRef, 'repo' | 'number'>, token?: string): Promise<Meta> {
  const p = await get(`/repos/${repo}/pulls/${number}`, token);
  const own = p.head.repo?.full_name ?? null;
  return { ...p, head: { ref: p.head.ref, sha: p.head.sha, repo: own, ...(own && own.toLowerCase() !== repo.toLowerCase() && { from: `${place(own).url}.git` }) } };
}

export async function fetchBranchMeta({ repo: name, branch = '' }: { repo: string; branch?: string }, token?: string): Promise<Meta> {
  const [owner, repo] = name.split('/');
  const { repository: r } = await graphql(
    `query($owner: String!, $repo: String!, $ref: String!) { repository(owner: $owner, name: $repo) {
      defaultBranchRef { name target { oid } }
      ref(qualifiedName: $ref) { target { oid ... on Commit { messageHeadline author { name } } } } } }`,
    { owner, repo, ref: `refs/heads/${branch}` }, token);
  if (!r?.ref) throw new Error(tr('A branch {branch} não existe mais no GitHub.', { branch }));
  return {
    title: branch,
    user: { login: r.ref.target.author?.name },
    base: { ref: r.defaultBranchRef.name, sha: r.defaultBranchRef.target.oid },
    head: { ref: branch, sha: r.ref.target.oid, repo: name },
  };
}

// ponytail: as 100 branches com commits mais recentes; paginar se fizer falta
export async function fetchBranches(name: string, token?: string) {
  const [owner, repo] = name.split('/');
  const { repository: r } = await graphql(
    `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) {
      defaultBranchRef { name }
      refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { totalCount nodes { name } } } }`,
    { owner, repo }, token);
  const main = r?.defaultBranchRef?.name;
  return { total: r?.refs.totalCount ?? 0, main, items: (r?.refs.nodes ?? []).map((b: Json) => b.name).filter((b: string) => b !== main) };
}

const COMMENT = 'databaseId bodyHTML createdAt url author { login }';
const toComment = (c: Json): Comment => ({ id: c.databaseId, html: c.bodyHTML, date: c.createdAt ?? c.submittedAt, url: c.url, author: c.author?.login ?? 'ghost', state: c.state });

export async function fetchDiscussion({ repo: name, number }: Pick<PrRef, 'repo' | 'number'>, token?: string): Promise<Discussion> {
  const [owner, repo] = name.split('/');
  const threads: Thread[] = [];
  let first: Json, after: string | null = null;
  do {
    const { repository }: Json = await graphql(
      `query($owner: String!, $repo: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
        bodyHTML createdAt viewerDidAuthor reviewDecision
        comments(last: 100) { totalCount nodes { ${COMMENT} } }
        reviews(last: 100) { totalCount nodes { databaseId bodyHTML submittedAt url state author { login } viewerDidAuthor commit { oid } comments(first: 1) { nodes { replyTo { databaseId } } } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        reviewThreads(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes {
          id isResolved isOutdated path line startLine diffSide comments(first: 100) { nodes { ${COMMENT} } } } } } } }`,
      { owner, repo, number, after }, token);
    const page: Json = repository?.pullRequest;
    if (!page) throw new Error(tr('Não foi possível ler os comentários desta PR.'));
    first ??= page;
    for (const t of page.reviewThreads.nodes) {
      threads.push({ id: t.id, resolved: t.isResolved, outdated: t.isOutdated, path: t.path, line: t.isOutdated ? null : t.line, start: t.startLine, side: t.diffSide, comments: t.comments.nodes.map(toComment) });
    }
    after = page.reviewThreads.pageInfo.hasNextPage ? page.reviewThreads.pageInfo.endCursor : null;
  } while (after);

  const talk = first.comments, reviews = first.reviews;
  // responder a uma conversa também cria uma "revisão" vazia no GitHub; ela não significa que a pessoa releu o código
  const mine = reviews.nodes.findLast((r: Json) => r.viewerDidAuthor && r.submittedAt && r.commit && (r.state !== 'COMMENTED' || r.bodyHTML || r.comments.nodes.some((c: Json) => !c.replyTo)));
  return {
    html: first.bodyHTML,
    created: first.createdAt,
    isAuthor: first.viewerDidAuthor,
    decision: first.reviewDecision,
    lastReview: mine ? { sha: mine.commit.oid, date: mine.submittedAt } : null,
    checks: first.commits?.nodes[0]?.commit.statusCheckRollup?.state ?? null,
    hidden: talk.totalCount - talk.nodes.length + reviews.totalCount - reviews.nodes.length,
    // uma revisão "COMMENTED" sem texto é só o envelope dos comentários de linha, que já aparecem no diff
    timeline: [...talk.nodes.map(toComment), ...reviews.nodes.filter((r: Json) => r.submittedAt && (r.bodyHTML || r.state !== 'COMMENTED')).map(toComment)].sort((a, b) => a.date.localeCompare(b.date)),
    threads,
  };
}

export function toReviewPayload(sha: string, { event, body, comments }: ReviewInput) {
  checkReview({ event, body, comments });
  if (event === 'REQUEST_CHANGES' && !body.trim()) throw new Error(tr('Para pedir mudanças, o GitHub exige um resumo.'));
  return {
    commit_id: sha,
    event,
    body,
    comments: comments.map((c) => ({ path: c.path, side: c.side, line: c.line, body: c.body, ...(c.start && c.start < c.line && { start_line: c.start, start_side: c.side }) })),
  };
}

export const submitReview = (pr: PrRef, review: ReviewInput, token: string | undefined) => get(`/repos/${pr.repo}/pulls/${pr.number}/reviews`, token, toReviewPayload(pr.sha, review));
export const postComment = (pr: PrRef, body: Json, token: string | undefined) => get(`/repos/${pr.repo}/issues/${pr.number}/comments`, token, { body });
export const postReply = (pr: PrRef, commentId: number | string, body: Json, token: string | undefined) => get(`/repos/${pr.repo}/pulls/${pr.number}/comments/${Number(commentId)}/replies`, token, { body });
export const setResolved = (_pr: unknown, threadId: number | string, resolved: boolean, token: string | undefined) =>
  graphql(`mutation($id: ID!) { ${resolved ? 'resolveReviewThread' : 'unresolveReviewThread'}(input: { threadId: $id }) { thread { isResolved } } }`, { id: threadId }, token);

// Ambientes publicados para este commit (Vercel, Netlify e afins): [{ name, url }]
export async function fetchPreviews({ repo: name, sha }: { repo: string; sha: string }, token?: string): Promise<Preview[]> {
  const [owner, repo] = name.split('/');
  const { repository } = await graphql(
    `query($owner: String!, $repo: String!, $sha: GitObjectID!) { repository(owner: $owner, name: $repo) { object(oid: $sha) { ... on Commit {
      deployments(last: 20) { nodes { environment latestStatus { state environmentUrl } } } } } } }`,
    { owner, repo, sha }, token);
  const list = (repository?.object?.deployments?.nodes ?? []).filter((d: Json) => d?.latestStatus?.state === 'SUCCESS' && https(d.latestStatus.environmentUrl));
  return [...new Map<string, Preview>(list.map((d: Json) => [d.latestStatus.environmentUrl, { name: d.environment, url: d.latestStatus.environmentUrl }])).values()];
}

// ---------- Checks ----------
const BAD = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']);
const https = (url?: string | null) => (url && /^https:\/\//.test(url) ? url : null);
const outcome = (c: Json) => (c.conclusion ?? c.state ?? c.status);
export function toCheck(c: Json): Check {
  const result = outcome(c);
  const own = c.__typename === 'CheckRun';
  return {
    // nos checks do GitHub Actions, o número do check é o do job, que dá acesso ao log
    job: own && c.checkSuite?.app?.slug === 'github-actions' ? c.databaseId : null,
    name: own ? [c.checkSuite?.workflowRun?.workflow?.name, c.name].filter(Boolean).join(' / ') : c.context,
    result: BAD.has(result) ? 'bad' : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(result) ? 'ok' : 'pending',
    skipped: result === 'SKIPPED',
    text: (own ? c.title : c.description) ?? '',
    url: https(own ? c.detailsUrl : c.targetUrl),
    notes: (c.annotations?.nodes ?? []).filter((a: Json) => a.annotationLevel !== 'NOTICE').map((a: Json) => ({ path: a.path, line: a.location?.start?.line ?? null, message: a.message, bad: a.annotationLevel === 'FAILURE' })),
  };
}
export async function fetchChecks({ repo: name, number }: Pick<PrRef, 'repo' | 'number'>, token?: string) {
  const [owner, repo] = name.split('/');
  const { repository } = await graphql(
    `query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
      commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { totalCount nodes { __typename
        ... on CheckRun { databaseId name status conclusion title detailsUrl checkSuite { app { slug } workflowRun { workflow { name } } } annotations(first: 20) { nodes { path message annotationLevel location { start { line } } } } }
        ... on StatusContext { context state description targetUrl } } } } } } } } } }`,
    { owner, repo, number }, token);
  const commit = repository?.pullRequest?.commits.nodes[0]?.commit;
  const contexts = commit?.statusCheckRollup?.contexts;
  const order = { bad: 0, pending: 1, ok: 2 };
  const items = ((contexts?.nodes ?? []) as Json[]).filter(Boolean).map(toCheck).sort((a, b) => order[a.result] - order[b.result]);
  return { sha: commit?.oid, total: contexts?.totalCount ?? 0, items };
}

export const fetchJobLog = (pr: PrRef, job: number | string, token: string | undefined) => get(`/repos/${pr.repo}/actions/jobs/${Number(job)}/logs`, token, null, { as: 'text' }).catch((e) => {
  throw new Error(/Não encontrado|403/.test(e.message) ? tr('O log não está disponível. Ele pode ter expirado, o job pode não ter terminado, ou falta ao token a permissão "Actions" (leitura).') : e.message);
});
// ---------- Merge ----------
const METHODS: Record<string, string> = { MERGE: 'merge', SQUASH: 'squash', REBASE: 'rebase' };
export async function fetchMergeInfo({ repo: name, number, sha }: PrRef, token?: string): Promise<MergeInfo> {
  const [owner, repo] = name.split('/');
  const { repository: r } = await graphql(
    `query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) {
      mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod viewerPermission
      pullRequest(number: $number) { state isDraft mergeable mergeStateStatus reviewDecision headRefOid } } }`,
    { owner, repo, number }, token);
  const pr = r?.pullRequest;
  if (!pr) throw new Error(tr('Não foi possível consultar a PR.'));
  const methods = [r.mergeCommitAllowed && 'merge', r.squashMergeAllowed && 'squash', r.rebaseMergeAllowed && 'rebase'].filter((m): m is string => !!m);
  const blocked = pr.state !== 'OPEN' ? tr('A PR não está mais aberta.')
    : pr.isDraft ? tr('A PR ainda é um rascunho.')
      : pr.headRefOid !== sha ? tr('A PR recebeu commits novos. Recarregue-a e revise-os antes de mesclar.')
        : pr.mergeable === 'CONFLICTING' ? tr('Há conflitos com a branch de destino.')
          : !['WRITE', 'MAINTAIN', 'ADMIN'].includes(r.viewerPermission) ? tr('Sua conta não tem permissão de escrita neste repositório.')
            : !methods.length ? tr('O repositório não permite nenhum método de merge por aqui.') : null;
  return { blocked, methods, method: methods.includes(METHODS[r.viewerDefaultMergeMethod]) ? METHODS[r.viewerDefaultMergeMethod] : methods[0], state: pr.mergeStateStatus, decision: pr.reviewDecision };
}
export function toMergePayload(sha: string, { method, title, message }: MergeOptions) {
  if (!Object.values(METHODS).includes(method)) throw new Error(tr('Método de merge inválido.'));
  // com `sha`, o GitHub recusa se alguém enviou commits depois do que foi revisado
  return { sha, merge_method: method, ...(method !== 'rebase' && title?.trim() && { commit_title: title.trim(), commit_message: message ?? '' }) };
}
export const mergePr = (pr: PrRef, options: MergeOptions, token: string | undefined) => get(`/repos/${pr.repo}/pulls/${pr.number}/merge`, token, toMergePayload(pr.sha, options), { method: 'PUT' });
