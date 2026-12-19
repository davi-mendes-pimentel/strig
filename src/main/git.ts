import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { place } from '../shared/repo.ts';
import type { Commit, FileStatus, RawFile } from '../shared/types.ts';
import type { Clone, Failure, GitAuth, SourceTexts } from './types.ts';
import { tr } from '../shared/i18n.ts';

const exec = promisify(execFile);

// O AppImage injeta as próprias bibliotecas, que podem quebrar os programas do sistema.
export function systemEnv() {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (env.APPDIR && env.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH.split(':').filter((p) => p && !p.startsWith(env.APPDIR!)).join(':');
  if (!env.LD_LIBRARY_PATH) delete env.LD_LIBRARY_PATH;
  return env;
}

// auth: { host, user, token }, ou nada para usar só as credenciais de git do usuário
function gitEnv(auth?: GitAuth | null) {
  const env: NodeJS.ProcessEnv = { ...systemEnv(), LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };
  // Pelo ambiente, para o token não aparecer na lista de processos nem ir a outro host.
  if (auth) Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.https://${auth.host}/.extraheader`, GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`${auth.user}:${auth.token}`).toString('base64')}` });
  return env;
}

// `input` vai para a entrada padrão do comando.
export async function git(dir: string, args: string[], auth?: GitAuth | null, env?: NodeJS.ProcessEnv, input?: string | Buffer | null): Promise<string> {
  try {
    const run = exec('git', ['-C', dir, ...args], { env: { ...gitEnv(auth), ...env }, maxBuffer: 256 * 2 ** 20, timeout: 180_000 });
    if (input != null) run.child.stdin!.on('error', () => {}).end(input);
    return (await run).stdout;
  } catch (error) {
    const e = error as Failure;
    if (e.code === 'ENOENT') throw new Error(tr('O git não está instalado.'));
    if (e.killed) throw new Error(tr('O git demorou demais ou devolveu dados demais.'));
    // alguns comandos usam o código de saída como resposta: quem chama decide
    throw Object.assign(new Error(`git ${args[0]} falhou: ${(e.stderr || e.message).trim()}`), { code: e.code, stdout: e.stdout });
  }
}

// Aceita https, ssh e apelidos de host do ~/.ssh/config (ex.: git@github-trabalho:dono/repo).
export function remoteFor(remotes: string, repo: string) {
  const want = place(repo);
  for (const line of remotes.split('\n')) {
    const [, name, url] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? [];
    const [, host, path] = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/.exec(url ?? '') ?? [];
    if (host?.includes(want.id) && path!.toLowerCase() === want.path.toLowerCase()) return name;
  }
}

export async function checkClone(dir: string, repo: string) {
  const remote = remoteFor(await git(dir, ['remote', '-v']), repo);
  if (!remote) throw new Error(tr('A pasta {dir} não tem um remote apontando para {path} no {name}.', { dir, path: place(repo).path, name: place(repo).name }));
  return { dir, remote };
}

// Tenta a pasta já escolhida e, depois, pastas com o nome do repositório ao lado das outras conhecidas.
export async function findClone(repo: string, known: Record<string, string>) {
  const siblings = new Set(Object.values(known).map((d) => join(dirname(d), basename(repo))));
  for (const dir of [known[repo.toLowerCase()], ...siblings]) {
    const clone = dir && (await checkClone(dir, repo).catch(() => null));
    if (clone) return clone;
  }
  return null;
}

// Só acrescenta objetos ao clone: branches, FETCH_HEAD e arquivos de trabalho ficam intactos.
// `from` é a URL do fork de onde a PR veio, para quando o repositório de destino não tem os commits dele.
export async function ensureCommits({ dir, remote }: Clone, shas: string[], auth?: GitAuth | null, from?: string) {
  const missing: string[] = [];
  for (const sha of shas) await git(dir, ['cat-file', '-e', `${sha}^{commit}`]).catch(() => missing.push(sha));
  if (!missing.length) return;
  const fetchFrom = async (source: string, list: string[]) => {
    const args = ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', source, ...list];
    try {
      await git(dir, args); // credenciais de git do usuário
    } catch (e) {
      if (!auth) throw e;
      await git(dir, args, auth).catch(() => { throw e; });
    }
  };
  try {
    await fetchFrom(remote, missing);
  } catch (e) {
    if (!from) throw e;
    for (const sha of missing) await fetchFrom(remote, [sha]).catch(() => fetchFrom(from, [sha])).catch(() => { throw e; });
  }
}

// Envia um commit a uma branch do servidor, sem forçar: se alguém enviou algo antes, o servidor recusa.
export async function pushCommit({ dir }: Pick<Clone, 'dir'>, to: string, sha: string, branch: string, auth?: GitAuth | null) {
  const args = ['push', '--quiet', to, `${sha}:refs/heads/${branch}`];
  await git(dir, args).catch(async (e) => {
    if (/non-fast-forward|fetch first|stale info/i.test(e.message)) throw new Error(tr('Alguém enviou commits a esta branch depois que você a abriu. Nada foi enviado. Recarregue e resolva de novo.'));
    if (!auth) throw e;
    await git(dir, args, auth).catch(() => { throw e; });
  });
}

const STATUS: Record<string, FileStatus> = { A: 'added', D: 'removed', M: 'modified', R: 'renamed', C: 'copied', T: 'type changed' };

// As três saídas vêm do mesmo diff, portanto na mesma ordem.
export function parseDiff(nameStatus: string, numstat: string, patch: string) {
  const names = nameStatus.split('\0');
  const stats = numstat.split('\0');
  const chunks = patch.split(/(?<=^|\n)(?=diff --git )/).filter((c) => c.startsWith('diff --git '));
  const files: RawFile[] = [];
  while (names[0]) {
    const letter = names.shift()![0];
    const moved = letter === 'R' || letter === 'C';
    const previous = moved ? names.shift() : undefined;
    const path = names.shift()!;
    const [additions, deletions] = stats.shift()!.split('\t');
    if (moved) stats.splice(0, 2);
    // mudança de tipo (ex.: arquivo vira symlink) gera dois blocos: remoção e criação
    const hunks = chunks.splice(0, letter === 'T' ? 2 : 1).map((c) => c.slice(c.search(/(?<=\n)@@ /)).replace(/\n$/, '')).filter((c) => c.startsWith('@@ '));
    files.push({ path, previous, status: STATUS[letter] ?? 'modified', binary: additions === '-', additions: Number(additions) || 0, deletions: Number(deletions) || 0, patch: hunks.join('\n') || undefined });
  }
  return files;
}

export async function diffPr(clone: Clone, base: string, head: string, auth?: GitAuth | null, from?: string) {
  await ensureCommits(clone, [base, head], auth, from);
  const mergeBase = (await git(clone.dir, ['merge-base', base, head]).catch(() => {
    throw new Error(tr('Não há ancestral comum no clone. Se ele for raso, rode "git fetch --unshallow" nele.'));
  })).trim();
  return treeDiff(clone.dir, mergeBase, head);
}

async function treeDiff(dir: string, from: string, to: string, paths: string[] = []) {
  // Opções explícitas para que a configuração pessoal do git não mude o formato.
  const diff = (...opts: string[]) => git(dir, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--submodule=short', '--ignore-submodules=none', '--diff-algorithm=default', '--indent-heuristic', '--inter-hunk-context=0', '-M', ...opts, from, to, '--', ...paths]);
  const [names, stats, patch] = await Promise.all([diff('--name-status', '-z'), diff('--numstat', '-z'), diff('-p', '-U3')]);
  return parseDiff(names, stats, patch);
}

// O que mudou na PR desde o commit `since`. Comparar os dois commits direto misturaria o que veio da branch de
// destino num merge ou rebase; por isso a versão antiga é antes levada, em memória, para a base atual.
export async function diffSince(clone: Clone, base: string, since: string, head: string, auth?: GitAuth | null) {
  // `since` pode vir de um arquivo importado; não pode virar opção do git
  if (!/^[0-9a-f]{40,64}$/.test(since)) throw new Error(tr('Commit inválido.'));
  await ensureCommits(clone, [since], auth, clone.from).catch(() => {
    throw new Error(tr('O commit {v0} não está mais disponível no clone nem no servidor.', { v0: since.slice(0, 7) }));
  });
  const { dir } = clone;
  const mergeBase = (await git(dir, ['merge-base', base, head])).trim();
  // Falha se houver conflito com a base nova (ou git anterior a 2.38): aí vale a comparação direta.
  const tree = await git(dir, ['merge-tree', '--write-tree', since, mergeBase]).then((s) => s.split('\n')[0], () => null);
  const [files, log] = await Promise.all([
    treeDiff(dir, tree ?? since, head),
    // --cherry-pick: commits apenas reaplicados por um rebase não são novos
    git(dir, ['log', '--right-only', '--cherry-pick', '--no-merges', '--no-show-signature', '--format=%H%x00%s%x00%an%x00%cI', `${since}...${head}`, `^${mergeBase}`, '--']),
  ]);
  const commits: Commit[] = log.split('\n').filter(Boolean).map((line) => {
    const [sha, title, author, date] = line.split('\0');
    return { sha, title, author, date };
  });
  return { files, commits, approximate: !tree };
}

export const mergeBase = async (dir: string, base: string, head: string) => (await git(dir, ['merge-base', base, head])).trim();

// Commits da PR, do mais antigo ao mais novo.
export async function listCommits(dir: string, from: string, head: string) {
  const log = await git(dir, ['log', '--reverse', '--no-merges', '--no-show-signature', '--format=%H%x00%s%x00%an%x00%cI%x00%b%x1e', `${from}..${head}`, '--']);
  return log.split('\x1e').map((r) => r.trim()).filter(Boolean).map((row) => {
    const [sha, title, author, date, body] = row.split('\0');
    return { sha, title, author, date, body: body.trim() };
  });
}
export const diffCommit = (dir: string, sha: string) => treeDiff(dir, `${sha}^`, sha);

// Quem escreveu as linhas: [{ sha, author, date, title, body, lines: [n] }], do commit mais novo ao mais antigo.
export async function blame(dir: string, sha: string, path: string, start: number, end: number) {
  // a lista pessoal de revisões ignoradas pode apontar para um arquivo que não existe neste repositório
  const out = await git(dir, ['-c', 'blame.ignoreRevsFile=', 'blame', '--porcelain', '-L', `${start},${end}`, sha, '--', path]);
  const found = new Map<string, number[]>();
  for (const line of out.split('\n')) {
    const [, id, n] = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(line) ?? [];
    if (id) found.set(id, [...(found.get(id) ?? []), Number(n)]);
  }
  const commits = await Promise.all([...found].slice(0, 20).map(async ([id, lines]) => {
    const [title, author, date, body] = (await git(dir, ['show', '-s', '--no-show-signature', '--format=%s%x00%an%x00%cI%x00%b', id, '--'])).split('\0');
    return { sha: id, title, author, date, body: body.trim(), lines };
  }));
  return commits.sort((a, b) => b.date.localeCompare(a.date));
}

// Diferença crua entre dois commits, só nos caminhos dados: serve para reposicionar linhas.
export const diffPaths = (dir: string, from: string, to: string, paths: string[]) => (paths.length ? treeDiff(dir, from, to, paths) : []);

// Lidos da base, não da PR: quem abre a PR não pode mudar as regras da própria revisão.
// Os três, porque é comum o CLAUDE.md ser só um link ou "@AGENTS.md".
export async function readGuides(dir: string, base: string) {
  const all = await readSources(dir, base, ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md']);
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => !!e[1]?.trim()));
}

// Devolve { caminho: conteúdo }, com null para o que não é arquivo (ex.: submódulos).
export async function readSources(dir: string, sha: string, paths: string[]): Promise<SourceTexts> {
  const queue = [...paths];
  const sources: SourceTexts = Object.fromEntries(paths.map((p) => [p, null]));
  const worker = async () => {
    for (let p: string | undefined; (p = queue.shift()); ) sources[p] = await git(dir, ['cat-file', 'blob', `${sha}:${p}`]).catch(() => null);
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return sources;
}

// Copia uma versão do código para `dest`, com índice próprio: nem o clone nem a lista de worktrees mudam.
// Links simbólicos viram arquivos de texto, para o código da PR não apontar para fora da cópia.
export async function snapshot(dir: string, sha: string, dest: string) {
  const tmp = await mkdtemp(join(tmpdir(), 'strig-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index'), GIT_LFS_SKIP_SMUDGE: '1' };
  try {
    await git(dir, ['read-tree', sha], null, env);
    await git(dir, ['-c', 'core.symlinks=false', '-c', 'core.autocrlf=false', 'checkout-index', '--all', '--force', `--prefix=${dest}/`], null, env);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export const listFiles = async (dir: string, sha: string) => (await git(dir, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', sha])).split('\0').filter(Boolean);

// [{ path, line, column, text }] com a palavra inteira, em toda a versão `sha`.
export async function grepWord(dir: string, sha: string, word: string) {
  // sem resultado, o git grep sai com código 1 e sem mensagem
  const out = await git(dir, ['grep', '--full-name', '--no-color', '--column', '-n', '-I', '-w', '-F', '-z', '-m', '50', '-e', word, sha, '--', ':/']).catch((e) => {
    if (/git grep falhou: (Command failed.*)?$/s.test(e.message)) return '';
    throw e;
  });
  return out.split('\n').filter(Boolean).map((row) => {
    const [name, line, column, ...text] = row.split('\0');
    const path = name.slice(sha.length + 1);
    // o git conta a coluna em bytes
    const value = text.join('\0').replace(/\r$/, '');
    return { path, line: Number(line), column: Buffer.from(value).subarray(0, Number(column) - 1).toString().length, text: value };
  });
}
