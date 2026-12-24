// Código que só existe nesta máquina: alterações não commitadas, branches locais e stashes.
// Cada um vira um par de commits (base e versão nova), e o resto do app o trata como uma PR.
// Nada muda no clone: índice, arquivos, branches e stashes ficam como estão; só entram objetos soltos, que o git limpa sozinho.
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { git } from './git.ts';
import { PLACES } from '../shared/repo.ts';
import type { LocalItems, PlaceId, Target } from '../shared/types.ts';
import type { Clone, Meta } from './types.ts';
import { tr } from '../shared/i18n.ts';

const one = async (dir: string, ...args: string[]) => (await git(dir, args)).trim();
const maybe = (dir: string, ...args: string[]) => one(dir, ...args).catch(() => '');
const top = (dir: string) => one(dir, 'rev-parse', '--show-toplevel');

const BIG = 2 * 2 ** 20;
// Arquivos novos que costumam guardar segredos. Um modelo (.env.example) pode entrar.
export const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[^/]*)?|\.npmrc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|keystore|jks))$/i;

// Em que provedor e repositório esta pasta está: "dono/repo" ou "bitbucket:dono/repo".
export function repoOf(remotes: string) {
  const found: { name: string; repo: string }[] = [];
  for (const line of remotes.split('\n')) {
    const [, name, url] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? [];
    const [, host, path] = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url ?? '') ?? [];
    const id = host && (Object.keys(PLACES) as PlaceId[]).find((p) => host.includes(p));
    if (id) found.push({ name, repo: id === 'github' ? path : `${id}:${path}` });
  }
  return (found.find((f) => f.name === 'origin') ?? found[0])?.repo;
}
export async function identify(dir: string) {
  const root = await top(dir).catch(() => {
    throw new Error(tr('A pasta {dir} não é um repositório git.', { dir }));
  });
  const repo = repoOf(await git(root, ['remote', '-v']));
  if (!repo) throw new Error(tr('A pasta {dir} não tem um remote do GitHub nem do Bitbucket.', { dir }));
  return { dir: root, repo };
}

// A branch principal do remote, como o clone a conhece: "origin/main"
async function mainRef(dir: string, remote: string) {
  const head = await maybe(dir, 'symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`);
  for (const ref of [head, `${remote}/main`, `${remote}/master`]) if (ref && (await maybe(dir, 'rev-parse', '--verify', '--quiet', `refs/remotes/${ref}`))) return ref;
  return null;
}

export async function listLocal({ dir, remote }: Clone): Promise<LocalItems> {
  const current = await maybe(dir, 'symbolic-ref', '--short', 'HEAD');
  const [status, refs, stashes, main] = await Promise.all([
    git(dir, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames']),
    git(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%00%(committerdate:iso-strict)', 'refs/heads']),
    git(dir, ['stash', 'list', '--format=%H%x00%gs%x00%cI']).catch(() => ''),
    mainRef(dir, remote),
  ]);
  const rows = status.split('\0').filter(Boolean);
  const unmerged = rows.filter((r) => /^(DD|AU|UD|UA|DU|AA|UU)/.test(r)).length;
  const branches: LocalItems['branches'] = [];
  // ponytail: as 30 branches locais mexidas mais recentemente; listar todas se alguém sentir falta
  for (const row of main ? refs.split('\n').filter(Boolean).slice(0, 30) : []) {
    const [name, date] = row.split('\0');
    const ahead = Number(await maybe(dir, 'rev-list', '--count', '--no-merges', `refs/remotes/${main}..refs/heads/${name}`));
    if (ahead) branches.push({ branch: name, date, ahead, unpushed: Number(await maybe(dir, 'rev-list', '--count', `refs/heads/${name}`, '--not', `--remotes=${remote}`)) });
  }
  return {
    current: current || null, changed: rows.length, unmerged, branches,
    stashes: stashes.split('\n').filter(Boolean).map((s) => {
      const [sha, title, date] = s.split('\0');
      return { sha, title, date };
    }),
  };
}

// Um commit com o conteúdo da pasta. Mesmo conteúdo, mesmo hash: assim dá para saber se a análise ainda vale.
async function commitTree(dir: string, tree: string, parent: string, title: string) {
  const date = await one(dir, 'show', '-s', '--no-show-signature', '--format=%cI', parent);
  const who = (kind: string) => ({ [`GIT_${kind}_NAME`]: 'Strig', [`GIT_${kind}_EMAIL`]: 'strig@localhost', [`GIT_${kind}_DATE`]: date });
  return (await git(dir, ['-c', 'commit.gpgSign=false', 'commit-tree', tree, '-p', parent, '-m', title], null, { ...who('AUTHOR'), ...who('COMMITTER') })).trim();
}
async function withIndex<T>(run: (env: NodeJS.ProcessEnv, file: string) => Promise<T>) {
  const tmp = await mkdtemp(join(tmpdir(), 'strig-index-'));
  const file = join(tmp, 'index');
  try {
    return await run({ GIT_INDEX_FILE: file }, file);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function snapshotWork(dir: string) {
  const head = await one(dir, 'rev-parse', '--verify', 'HEAD^{commit}').catch(() => {
    throw new Error(tr('Este repositório ainda não tem nenhum commit.'));
  });
  const root = await top(dir);
  return withIndex(async (env, file) => {
    await copyFile(resolve(root, await one(root, 'rev-parse', '--git-path', 'index')), file).catch(() => git(root, ['read-tree', head], null, env));
    const add = (args: string[], input?: string) => git(root, ['-c', 'core.fsmonitor=false', '-c', 'core.safecrlf=false', 'add', ...args], null, env, input);
    await add(['-u', '--', ':/']);
    const skipped: { path: string; why: string }[] = [], fresh: string[] = [];
    for (const path of (await git(root, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').filter(Boolean)) {
      const size = path.endsWith('/') ? null : await stat(join(root, path)).then((s) => s.size, () => null);
      if (size === null) continue; // outro repositório dentro deste, ou apagado agora mesmo
      if (SECRET.test(path)) skipped.push({ path, why: tr('pode ter segredos') });
      else if (size > BIG) skipped.push({ path, why: tr('maior que 2 MB') });
      else fresh.push(path);
    }
    if (fresh.length) await add(['--pathspec-from-file=-', '--pathspec-file-nul'], fresh.map((p) => `:(literal)${p}`).join('\0'));
    const tree = (await git(root, ['write-tree'], null, env)).trim();
    return { head, skipped, sha: await commitTree(root, tree, head, tr('Alterações não commitadas')) };
  });
}

// No stash, os arquivos novos ficam num commit à parte (o terceiro pai).
async function snapshotStash(dir: string, sha: string) {
  const base = await one(dir, 'rev-parse', '--verify', `${sha}^1`);
  const extra = await maybe(dir, 'rev-parse', '--verify', '--quiet', `${sha}^3`);
  if (!extra) return { base, sha };
  return withIndex(async (env) => {
    await git(dir, ['read-tree', sha], null, env);
    await git(dir, ['update-index', '-z', '--index-info'], null, env, await git(dir, ['ls-tree', '-r', '-z', '--full-tree', extra]));
    return { base, sha: await commitTree(dir, (await git(dir, ['write-tree'], null, env)).trim(), base, 'Stash') };
  });
}

// ref: { local: 'work' } | { local: 'branch', branch } | { local: 'stash:<sha>' } -> meta no formato de uma PR
export async function localMeta({ dir, remote }: Clone, { local = '', branch = '' }: Pick<Target, 'local' | 'branch'>): Promise<Meta> {
  const me = await maybe(dir, 'config', 'user.name');
  const current = (await maybe(dir, 'symbolic-ref', '--short', 'HEAD')) || 'HEAD';
  const meta = (title: string, baseRef: string, base: string, headRef: string, sha: string, more?: Partial<Meta>): Meta => ({ title, body: '', user: { login: me || tr('você') }, state: 'local', base: { ref: baseRef, sha: base }, head: { ref: headRef, sha }, ...more });
  if (local === 'work') {
    const { head, sha, skipped } = await snapshotWork(dir);
    return meta(tr('Alterações não commitadas'), current, head, tr('sua pasta'), sha, { skipped });
  }
  if (local === 'branch') {
    const sha = await one(dir, 'rev-parse', '--verify', `refs/heads/${branch}^{commit}`).catch(() => {
      throw new Error(tr('A branch local {branch} não existe mais.', { branch }));
    });
    const main = await mainRef(dir, remote);
    if (!main) throw new Error(tr('Não encontrei a branch principal de "{remote}" neste clone. Rode: git remote set-head {remote2} --auto', { remote, remote2: remote }));
    return meta(branch, main, await one(dir, 'rev-parse', `refs/remotes/${main}`), branch, sha);
  }
  const [, stash] = /^stash:([0-9a-f]{40,64})$/.exec(local) ?? [];
  if (!stash) throw new Error(tr('Item local inválido.'));
  const info = (await git(dir, ['show', '-s', '--no-show-signature', '--format=%s%x00%cI', stash]).catch(() => {
    throw new Error(tr('Este stash não existe mais.'));
  })).trim().split('\0');
  const { base, sha } = await snapshotStash(dir, stash);
  return meta(info[0], base.slice(0, 7), base, 'stash', sha, { created: info[1] });
}
