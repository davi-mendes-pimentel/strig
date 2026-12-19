// Roda os testes da PR numa cópia do código, a pedido. Como a prévia das telas, executa código da PR com as permissões do usuário.
import { execFile, spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { isTest } from '../shared/patch.ts';
import type { PrFile, TestProject, TestRun } from '../shared/types.ts';
import { listFiles, readSources, snapshot } from './git.ts';
import { CACHE } from './inspect.ts';
import { childEnv, userPath } from './preview.ts';
import type { Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

const exec = promisify(execFile);
const exists = (path: string) => access(path).then(() => true, () => false);
export const quote = (s: string) => (/^[\w./@:=+-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const up = (cwd: string): string[] => (cwd === '.' ? ['.'] : [cwd, ...up(dirname(cwd))]);
const under = (cwd: string, path: string) => (cwd === '.' ? path : path.slice(cwd.length + 1));

// Arquivos que marcam a raiz de um projeto, e o que ler deles.
const MARKERS = ['package.json', 'pyproject.toml', 'pytest.ini', 'setup.py', 'setup.cfg', 'tox.ini', 'requirements.txt', 'go.mod', 'Cargo.toml', 'composer.json', 'Gemfile', 'pom.xml', 'build.gradle', 'build.gradle.kts'];
const LOCKS: Record<string, string> = { 'package-lock.json': 'npm ci', 'pnpm-lock.yaml': 'pnpm install --frozen-lockfile', 'yarn.lock': 'yarn install --frozen-lockfile', 'bun.lock': 'bun install', 'composer.lock': 'composer install', 'Gemfile.lock': 'bundle install' };
const DEPS = ['node_modules', 'vendor', '.venv', 'venv'];

interface Found { cwd: string; markers: string[]; texts: Record<string, string | null> }
// Os projetos com testes, o que tem mais testes alterados primeiro. `tests`: os arquivos de teste que a PR muda e não remove.
// `venv`: as pastas que têm .venv no clone. Sem IA e sem rodar nada.
export function testProjects(projects: Found[], tracked: string[], tests: string[], venv: Set<string> = new Set()): TestProject[] {
  const dirs = projects.map((p) => p.cwd);
  const owner = (path: string) => up(dirname(path)).find((d) => dirs.includes(d));
  const out: TestProject[] = [];
  for (const { cwd, markers, texts } of projects) {
    const has = (name: string) => markers.includes(name), text = (name: string) => texts[join(cwd, name)] ?? '';
    const mine = tests.filter((t) => owner(t) === cwd).map((t) => under(cwd, t)), files = mine.map(quote).join(' ');
    const inside = (re: RegExp) => tracked.some((t) => owner(t) === cwd && re.test(t));
    const add = (kind: string, all: string, pr: string | null) => out.push({ cwd, name: `${cwd === '.' ? 'raiz' : cwd} (${kind})`, all, pr: mine.length ? pr : null, tests: mine.length });
    if (has('package.json')) {
      let json: Json = {};
      try {
        json = JSON.parse(text('package.json'));
      } catch {
        // package.json inválido: sem testes daqui
      }
      const script: string = json.scripts?.test ?? '';
      if (script && !/no test specified/.test(script)) {
        const deps = { ...json.devDependencies, ...json.dependencies };
        const lock = up(cwd).flatMap((d) => Object.keys(LOCKS).filter((l) => tracked.includes(join(d, l))))[0] ?? '';
        const pm = lock.startsWith('pnpm') ? 'pnpm' : lock.startsWith('yarn') ? 'yarn' : lock.startsWith('bun') ? 'bun' : 'npm';
        const x = pm === 'npm' ? 'npx' : `${pm} exec`;
        const runner = deps.vitest || /\bvitest\b/.test(script) ? `${x} vitest run` : deps.jest || /\bjest\b/.test(script) ? `${x} jest` : deps.mocha ? `${x} mocha` : /\bnode\b.*--test\b/.test(script) ? 'node --test' : null;
        add(runner?.split(' ').at(-2) === 'vitest' ? 'Vitest' : runner?.includes('jest') ? 'Jest' : runner?.includes('mocha') ? 'Mocha' : 'npm', `${pm} test`, runner ? `${runner} ${files}` : `${pm} test -- ${files}`);
      }
    }
    if (['pyproject.toml', 'pytest.ini', 'setup.py', 'setup.cfg', 'tox.ini', 'requirements.txt'].some(has) && inside(/(^|\/)(test_[^/]*|[^/]*_test)\.py$/)) {
      const py = venv.has(cwd) ? '.venv/bin/python' : 'python3';
      add('pytest', `${py} -m pytest`, `${py} -m pytest ${files}`);
    }
    if (has('go.mod')) add('Go', 'go test ./...', `go test ${[...new Set(mine.map((t) => `./${dirname(t)}`))].map(quote).join(' ')}`);
    if (has('Cargo.toml')) add('Cargo', 'cargo test', mine.every((t) => /^tests\/[^/]+\.rs$/.test(t)) ? `cargo test ${mine.map((t) => `--test ${quote(basename(t, '.rs'))}`).join(' ')}` : 'cargo test');
    if (has('composer.json') && /phpunit|pestphp/.test(text('composer.json'))) {
      const bin = tracked.includes(join(cwd, 'artisan')) ? 'php artisan test' : /pestphp/.test(text('composer.json')) ? 'vendor/bin/pest' : 'vendor/bin/phpunit';
      add(bin.includes('artisan') ? 'Laravel' : bin.includes('pest') ? 'Pest' : 'PHPUnit', bin, `${bin} ${files}`);
    }
    if (has('Gemfile')) {
      if (/rspec/.test(text('Gemfile'))) add('RSpec', 'bundle exec rspec', `bundle exec rspec ${files}`);
      else if (inside(/_test\.rb$/)) add('Ruby', /\brails\b/.test(text('Gemfile')) ? 'bundle exec rails test' : 'bundle exec rake test', /\brails\b/.test(text('Gemfile')) ? `bundle exec rails test ${files}` : `bundle exec rake test TEST=${quote(mine.join(','))}`);
    }
    const classes = mine.map((t) => basename(t).replace(/\.(java|kt)$/, ''));
    if (has('pom.xml')) {
      const mvn = tracked.includes(join(cwd, 'mvnw')) ? './mvnw' : 'mvn';
      add('Maven', `${mvn} test`, `${mvn} test -Dtest=${quote(classes.join(','))}`);
    }
    if (has('build.gradle') || has('build.gradle.kts')) {
      const gradle = tracked.includes(join(cwd, 'gradlew')) ? './gradlew' : 'gradle';
      add('Gradle', `${gradle} test`, `${gradle} test ${classes.map((c) => `--tests ${quote(c)}`).join(' ')}`);
    }
  }
  return out.sort((a, b) => b.tests - a.tests);
}

// O que existe no clone: se as bibliotecas instaladas são as que a PR pede. Senão, o comando instala antes.
export async function findTests({ dir, sha, files }: { dir: string; sha: string; files: Pick<PrFile, 'path' | 'status'>[] }): Promise<TestProject[]> {
  const tracked = (await listFiles(dir, sha)).filter((p) => !/(^|\/)(node_modules|vendor)\//.test(p));
  const markers = tracked.filter((p) => MARKERS.includes(basename(p))).slice(0, 300);
  const texts = await readSources(dir, sha, markers.filter((p) => /(package|composer)\.json$|Gemfile$/.test(p)));
  const projects = Object.entries(Object.groupBy(markers, (p) => dirname(p))).map(([cwd, list]) => ({ cwd, markers: list!.map((p) => basename(p)), texts }));
  const venv = new Set((await Promise.all(projects.map(async (p) => ((await exists(join(dir, p.cwd, '.venv'))) ? [p.cwd] : [])))).flat());
  const found = testProjects(projects, tracked, files.filter((f) => f.status !== 'removed' && isTest(f.path)).map((f) => f.path), venv);
  // as bibliotecas do clone valem se o lockfile do clone é igual ao da PR e a pasta delas existe
  for (const p of found) {
    const lock = up(p.cwd).flatMap((d) => Object.keys(LOCKS).filter((l) => tracked.includes(join(d, l))).map((l) => join(d, l)))[0];
    if (!lock) continue;
    const [wanted] = Object.values(await readSources(dir, sha, [lock]));
    const deps = join(dir, dirname(lock), /composer/.test(lock) ? 'vendor' : /Gemfile/.test(lock) ? '' : 'node_modules');
    const same = wanted === (await readFile(join(dir, lock), 'utf8').catch(() => null)) && (await exists(deps));
    if (same) continue;
    const install = dirname(lock) === p.cwd ? LOCKS[basename(lock)] : `(cd ${quote(relative(p.cwd, dirname(lock)))} && ${LOCKS[basename(lock)]})`;
    p.all = `${install} && ${p.all}`;
    if (p.pr) p.pr = `${install} && ${p.pr}`;
  }
  return found;
}

const plain = (text: string) => text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, ''); // eslint-disable-line no-control-regex
const MAX_LOG = 400_000;
// Copia a PR, as bibliotecas e (se pedido) os .env do clone; roda; apaga a cópia no fim. `on` recebe o estado a cada mudança.
export function runTests({ dir, sha }: { dir: string; sha: string }, run: Omit<TestRun, 'phase' | 'log' | 'code'>, env: boolean, on: (state: TestRun) => void) {
  const ctrl = new AbortController(), { signal } = ctrl;
  const state: TestRun = { ...run, phase: 'copying', log: '', code: null };
  let home: string | undefined, pid: number | undefined, queued = 0;
  const say = (text = '') => {
    state.log = (state.log + plain(text)).slice(-MAX_LOG);
    // a saída de um teste chega em rajadas: um aviso a cada 150 ms basta
    queued ||= setTimeout(() => {
      queued = 0;
      on({ ...state });
    }, 150) as unknown as number;
  };
  const kill = (name: NodeJS.Signals) => {
    try {
      process.kill(-pid!, name);
    } catch {
      // já terminou
    }
  };
  const go = async () => {
    await mkdir(CACHE, { recursive: true, mode: 0o700 });
    home = await mkdtemp(join(CACHE, 'tests-'));
    const root = join(home, 'code');
    say(tr('Copiando o código da PR…\n'));
    await snapshot(dir, sha, root);
    const tracked = await listFiles(dir, sha);
    const dirs = [...new Set(tracked.filter((p) => MARKERS.includes(basename(p))).map((p) => dirname(p)))];
    for (const d of dirs) for (const name of DEPS) {
      // cópia, não link: os testes escrevem em cache e não podem mexer no clone
      if (await exists(join(dir, d, name))) await exec('cp', ['-a', '--reflink=auto', join(dir, d, name), join(root, d, name)], { signal });
    }
    if (env) for (const d of dirs) for (const n of await readdir(join(dir, d)).catch(() => [])) {
      if (/^\.env(\..+)?$/.test(n) && !tracked.includes(join(d, n))) await exec('cp', [join(dir, d, n), join(root, d, n)], { signal });
    }
    const path = await userPath();
    if (signal.aborted) return;
    state.phase = 'running';
    say(`$ ${run.command}\n`);
    const child = spawn('sh', ['-c', run.command], { cwd: join(root, run.cwd), env: { ...childEnv(path), CI: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    pid = child.pid;
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', say);
    state.code = await new Promise<number | null>((resolve, reject) => child.on('error', reject).on('close', resolve));
    if (!signal.aborted) say(`\n${state.code === 0 ? 'Passou' : tr('Falhou (código {code})', { code: state.code })}${state.code === 127 ? '. O programa não foi encontrado.' : ''}\n`);
  };
  const done: Promise<void> = go().catch((e: Error) => {
    if (!signal.aborted) say(`\n${e.message}\n`);
  }).then(async () => {
    if (pid) kill('SIGKILL'); // processos que tenham sobrado
    if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch((e) => console.error('Não foi possível apagar a cópia dos testes:', e.message));
    clearTimeout(queued);
    if (signal.aborted) state.log += '\nInterrompido.\n';
    on({ ...state, phase: signal.aborted ? 'stopped' : 'done' });
  });
  const stop = () => {
    ctrl.abort();
    if (pid) {
      kill('SIGTERM');
      const timer = setTimeout(() => kill('SIGKILL'), 3000);
      done.then(() => clearTimeout(timer));
    }
    return done;
  };
  return { stop, done };
}
