// Roda o frontend da PR numa cópia do repositório. É a única parte do Strig que executa código da PR, e só a pedido.
import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { listFiles, readSources, snapshot, systemEnv } from './git.ts';
import { CACHE } from './inspect.ts';
import type { AppState, FrontApp, PrFile } from '../shared/types.ts';
import type { Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

export interface News { phase?: AppState['phase']; url?: string; text?: string }

const exec = promisify(execFile);
const FRAMEWORKS: Record<string, string> = { next: 'Next.js', nuxt: 'Nuxt', astro: 'Astro', '@sveltejs/kit': 'SvelteKit', '@angular/core': 'Angular', gatsby: 'Gatsby', '@remix-run/react': 'Remix', 'react-scripts': tr('Create React App'), vite: 'Vite', '@vue/cli-service': tr('Vue CLI'), parcel: 'Parcel' };
const SCRIPTS = ['dev', 'start:dev', 'serve', 'start', 'storybook'];
const LOCKS: Record<string, string> = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'package-lock.json': 'npm' };
const MARKS: Record<string, string> = { '.modules.yaml': 'pnpm', '.yarn-integrity': 'yarn', '.yarn-state.yml': 'yarn', '.package-lock.json': 'npm' };
const INSTALL: Record<string, string> = { npm: 'npm ci', pnpm: 'pnpm install --frozen-lockfile', yarn: 'yarn install', bun: 'bun install' };
const exists = (path: string) => access(path).then(() => true, () => false);
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const up = (cwd: string): string[] => (cwd === '.' ? ['.'] : [cwd, ...up(dirname(cwd))]);

// Os frontends do repositório, o mais alterado pela PR primeiro: [{ cwd, name, command, ready, env }]
// `ready`: as bibliotecas instaladas no clone são as que a PR pede, então basta copiá-las.
export async function findApps({ dir, sha, files }: { dir: string; sha: string; files: Pick<PrFile, 'path'>[] }): Promise<FrontApp[]> {
  const tracked = await listFiles(dir, sha);
  const packages = tracked.filter((p) => basename(p) === 'package.json' && !p.includes('node_modules/')).slice(0, 300);
  const texts = await readSources(dir, sha, packages);
  const apps: FrontApp[] = [];
  for (const path of packages) {
    let json: Json;
    try {
      json = JSON.parse(texts[path] ?? '');
    } catch {
      continue;
    }
    const deps = { ...json.devDependencies, ...json.dependencies };
    const framework = Object.keys(FRAMEWORKS).find((n) => deps[n]), script = SCRIPTS.find((s) => json.scripts?.[s]);
    if (!framework || !script) continue;
    const cwd = dirname(path);
    const root = up(cwd).find((d) => Object.keys(LOCKS).some((l) => tracked.includes(join(d, l)))) ?? cwd;
    const locks = Object.keys(LOCKS).filter((l) => tracked.includes(join(root, l)));
    // com dois lockfiles, vale o gerenciador que instalou o que está no clone
    const marks: string[] = await readdir(join(dir, root, 'node_modules')).catch(() => []);
    const used = Object.keys(MARKS).find((m) => marks.includes(m)) ?? '';
    const lock = locks.find((l) => LOCKS[l] === MARKS[used]) ?? locks[0], pm = LOCKS[lock ?? ''] ?? MARKS[used] ?? 'npm';
    const wanted = lock ? (await readSources(dir, sha, [join(root, lock)]))[join(root, lock)] : texts[path];
    const ready = marks.length > 0 && !!wanted && wanted === (await readFile(join(dir, root, lock ?? 'package.json'), 'utf8').catch(() => null));
    const run = `${pm} run ${script}`, install = lock ? INSTALL[pm] : `${pm} install`;
    const back = relative(root, cwd);
    const env: string[] = [];
    for (const d of new Set([root, cwd])) for (const n of await readdir(join(dir, d)).catch(() => [])) if (/^\.env(\..+)?$/.test(n) && !tracked.includes(join(d, n))) env.push(join(d, n));
    apps.push({ cwd, name: `${json.name ?? (cwd === '.' ? basename(dir) : cwd)} (${FRAMEWORKS[framework]})`, command: ready ? run : back ? `(cd ${quote(relative(cwd, root))} && ${install}) && ${run}` : `${install} && ${run}`, ready, env });
  }
  // o arquivo é do package.json mais próximo
  const owner = (path: string) => up(dirname(path)).find((d) => packages.includes(join(d, 'package.json')));
  const changed = (a: FrontApp) => files.filter((f) => owner(f.path) === a.cwd).length;
  return apps.map((app) => ({ app, n: changed(app) })).sort((a, b) => b.n - a.n).map(({ app }) => app);
}

// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '');
// O endereço que o servidor de desenvolvimento anuncia.
export function findUrl(text: string) {
  const m = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+[^\s'")\]]*/.exec(plain(text));
  return m ? m[0].replace(/\/\/(0\.0\.0\.0|\[::\])/, '//localhost').replace(/[.,]$/, '') : null;
}

// O código da PR não recebe as credenciais do Strig.
export function childEnv(path?: string | null) {
  const env: NodeJS.ProcessEnv = { ...systemEnv(), BROWSER: 'none', NO_COLOR: '1', ...(path && { PATH: path }) };
  for (const k of Object.keys(env)) if (/^(GITHUB_TOKEN|GH_TOKEN|BITBUCKET_|ANTHROPIC_|CLAUDE|ELECTRON_|APPIMAGE$|APPDIR$|NODE_OPTIONS$|FORCE_COLOR$)/.test(k)) delete env[k];
  return env;
}
// Aberto pelo menu do sistema, o Strig não herda o PATH do nvm e afins, que só o terminal configura.
export async function userPath() {
  const { stdout } = await exec('setsid', ['-w', process.env.SHELL || 'bash', '-ic', 'printf "\\n@@%s" "$PATH"'], { env: childEnv(), timeout: 10_000 }).catch(() => ({ stdout: '' }));
  return stdout.split('\n@@')[1]?.trim() || null;
}

// Devolve { stop, done }. `on` recebe { phase, url, text, code } conforme avança.
export function startApp({ dir, sha }: { dir: string; sha: string }, app: FrontApp, { command, env }: { command: string; env: boolean }, on: (news: News) => void) {
  const ctrl = new AbortController(), { signal } = ctrl;
  let home: string | undefined, child: ChildProcessByStdio<null, Readable, Readable> | undefined, url: string | null = null;
  const kill = (name: NodeJS.Signals) => {
    try {
      process.kill(-child!.pid!, name); // o grupo todo: o servidor costuma ser neto do comando
    } catch {
      // já terminou
    }
  };
  const run = async () => {
    await mkdir(CACHE, { recursive: true, mode: 0o700 });
    home = await mkdtemp(join(CACHE, 'pr-'));
    const root = join(home, 'code');
    on({ phase: 'copying', text: tr('Copiando o código da PR…\n') });
    await snapshot(dir, sha, root);
    if (env) for (const path of app.env) await cp(join(dir, path), join(root, path));
    if (app.ready) {
      on({ text: tr('Copiando o node_modules do clone…\n') });
      // cópia, não link: o servidor escreve ali dentro e não pode mexer no clone
      for (const p of (await listFiles(dir, sha)).filter((x) => basename(x) === 'package.json' && !x.includes('node_modules/'))) {
        const from = join(dir, dirname(p), 'node_modules');
        if (await exists(from)) await exec('cp', ['-a', '--reflink=auto', from, join(root, dirname(p), 'node_modules')], { signal });
      }
    }
    const path = await userPath();
    if (signal.aborted) return;
    on({ phase: 'starting', text: `$ ${command}\n` });
    const mine = (child = spawn('sh', ['-c', command], { cwd: join(root, app.cwd), env: childEnv(path), detached: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    let tail = '';
    for (const s of [mine.stdout, mine.stderr]) s.setEncoding('utf8').on('data', (text: string) => {
      tail = (tail + text).slice(-2000);
      // só linhas completas: a porta pode chegar partida
      if (!url && (url = findUrl(tail.slice(0, tail.lastIndexOf('\n') + 1)))) on({ phase: 'running', url });
      on({ text: plain(text) });
    });
    const code = await new Promise((resolve, reject) => mine.on('error', reject).on('close', resolve));
    if (!signal.aborted) on({ text: tr('\nO comando terminou (código {code}).{v1}\n', { code, v1: code === 127 ? tr(' O programa não foi encontrado.') : '' }) });
  };
  const done: Promise<void> = run().catch((e: Error) => {
    if (!signal.aborted) on({ text: `\n${e.message}\n` });
  }).then(async () => {
    if (child) kill('SIGKILL'); // netos que tenham sobrado
    if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch((e) => console.error('Não foi possível apagar a prévia:', e.message));
    on({ phase: 'stopped' });
  });
  const stop = () => {
    ctrl.abort();
    if (child) {
      kill('SIGTERM');
      const timer = setTimeout(() => kill('SIGKILL'), 3000);
      done.then(() => clearTimeout(timer));
    }
    return done;
  };
  return { stop, done };
}

// Junta o endereço e a rota, sem deixar a rota (que vem da análise) levar a outro site.
export function screenUrl(base: string, route: string) {
  let root;
  try {
    root = new URL(base);
  } catch {
    throw new Error(tr('Informe o endereço completo, como http://localhost:3000.'));
  }
  if (!/^https?:$/.test(root.protocol)) throw new Error(tr('O endereço precisa começar por http:// ou https://.'));
  const path = `/${String(route ?? '').trim().replace(/^[/\\]+/, '')}`;
  const prefix = root.pathname.replace(/\/$/, '');
  const url = new URL(prefix && path !== prefix && !path.startsWith(`${prefix}/`) ? prefix + path : path, root.origin);
  if (url.origin !== root.origin) throw new Error(tr('A rota aponta para outro site.'));
  return url.href;
}
