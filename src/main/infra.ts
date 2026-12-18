// O que a PR muda fora do código: variáveis de ambiente, bibliotecas, build, CI, banco. Sem IA.
import { dirname } from 'node:path/posix';
import { isTest, parsePatch } from '../shared/patch.ts';
import type { Area, DepChange, EnvChange, InfraFacts, PrFile, ScriptChange } from '../shared/types.ts';
import type { Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

interface Dep { name: string; version: string; kind: string }
interface Tools {
  before(path: string): Promise<string | null> | string | null;
  after(path: string): Promise<string | null> | string | null;
  inBase(word: string): Promise<{ path: string }[]> | { path: string }[];
  inHead(word: string): Promise<{ path: string }[]> | { path: string }[];
  paths(): Promise<string[]> | string[];
}

// ---------- Variáveis de ambiente ----------
const NAME = '([A-Z][A-Z0-9_]+)';
const ENV_USE = [
  `\\b(?:process|Bun)\\.env\\??\\.${NAME}\\b`, `\\bimport\\.meta\\.env\\??\\.${NAME}\\b`, `\\b(?:process\\.env|import\\.meta\\.env|os\\.environ|ENV|\\$_ENV|\\$_SERVER)\\[\\s*['"]${NAME}['"]`,
  `\\b(?:getenv|Getenv|LookupEnv|env|Deno\\.env\\.get|os\\.environ\\.get|ENV\\.fetch|env::var(?:_os)?|GetEnvironmentVariable)\\(\\s*['"]${NAME}['"]`, `\\benv!\\(\\s*"${NAME}"`,
  `\\$\\{\\{\\s*(?:secrets|vars)\\.${NAME}`,
].map((re) => new RegExp(re, 'g'));
const DOTENV = /(^|\/)\.env(\.[\w.-]+)?$|\.env$/;
const COMPOSE = /(^|\/)(docker-)?compose[\w.-]*\.ya?ml$/;
const SAMPLE = /\.env[\w.-]*\.?(example|sample|dist|template|defaults?)$|(^|\/)env\.example$/;
const PROSE = /\.(md|mdx|rst|txt|adoc)$/i;
const PROVIDED = new Set(['NODE_ENV', 'HOME', 'PATH', 'PWD', 'USER', 'TMPDIR', 'CI', 'DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'REQUEST_METHOD', 'REQUEST_URI', 'HTTP_HOST', 'REMOTE_ADDR']);
export function envNames(path: string, text: string) {
  const found: (string | undefined)[] = ENV_USE.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));
  if (DOTENV.test(path) || SAMPLE.test(path)) found.push(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/.exec(text)?.[1]);
  if (COMPOSE.test(path)) found.push(...[...text.matchAll(/\$\{([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
  return [...new Set(found.filter((n): n is string => !!n && !PROVIDED.has(n) && !/^(GITHUB|RUNNER)_/.test(n)))];
}

// ---------- Bibliotecas ----------
const LOCKS = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json'];
const json = (sections: [string, string][]) => (text: string): Dep[] => {
  const data = JSON.parse(text);
  return sections.flatMap(([key, kind]) => Object.entries<Json>(data[key] ?? {}).filter(([, v]) => typeof v === 'string').map(([name, version]) => ({ name, version, kind })));
};
const lines = (re: RegExp) => (text: string): Dep[] => text.split('\n').flatMap((l) => {
  const m = re.exec(l);
  return m ? [{ name: m[1], version: (m[2] ?? '').trim(), kind: 'runtime' }] : [];
});
// ponytail: TOML lido por linhas; cobre `nome = "versão"`, `nome = { version = … }` e a lista do PEP 621
const toml = (text: string): Dep[] => {
  let section = '', inList = false;
  return text.split('\n').flatMap((raw) => {
    const l = raw.replace(/\s+#.*$/, '').trim();
    const head = /^\[+([^\]]+)\]+$/.exec(l);
    if (head) return (section = head[1]), (inList = false), [];
    const kind = /dev|test|build|optional|group/.test(section) ? 'dev' : 'runtime';
    if (/^(dependencies|[\w-]+)\s*=\s*\[/.test(l) && (/^dependencies/.test(l) || /optional-dependencies|dependency-groups/.test(section))) inList = true;
    if (inList) {
      const items = [...l.matchAll(/["']([\w.-]+)(?:\[[^\]]*\])?\s*([^"']*)["']/g)].map((m) => ({ name: m[1], version: m[2].trim(), kind }));
      if (/\]\s*,?$/.test(l.replace(/["'][^"']*["']/g, ''))) inList = false;
      return items;
    }
    const m = /dependencies/.test(section) && /^["']?([\w.-]+)["']?\s*=\s*(.+)$/.exec(l);
    return m && m[1] !== 'python' ? [{ name: m[1], version: /version\s*=\s*["']([^"']+)/.exec(m[2])?.[1] ?? /^["']([^"']+)/.exec(m[2])?.[1] ?? m[2], kind }] : [];
  });
};
const MANIFESTS: [RegExp, (text: string) => Dep[], string[]][] = [
  [/(^|\/)package\.json$/, json([['dependencies', 'runtime'], ['devDependencies', 'dev'], ['peerDependencies', 'peer'], ['optionalDependencies', 'runtime']]), LOCKS],
  // os catálogos do pnpm guardam as versões que os package.json só citam
  [/(^|\/)pnpm-workspace\.yaml$/, lines(/^\s+['"]?(@?[\w./-]+)['"]?:\s*['"]?([~^]?\d[^\s'"]*)/), ['pnpm-lock.yaml']],
  [/(^|\/)composer\.json$/, json([['require', 'runtime'], ['require-dev', 'dev']]), ['composer.lock']],
  [/(^|\/)requirements[\w.-]*\.(txt|in)$/, lines(/^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*((?:[<>=!~]=?|===)[^#;]*)?(?:[#;].*)?$/), []],
  [/(^|\/)go\.mod$/, lines(/^\s*(?:require\s+)?([\w-]+(?:\.[\w-]+)+(?:\/[\w.~-]+)*)\s+(v\S+)/), ['go.sum']],
  [/(^|\/)Cargo\.toml$/, toml, ['Cargo.lock']],
  [/(^|\/)pyproject\.toml$/, toml, ['uv.lock', 'poetry.lock']],
  [/(^|\/)Gemfile$/, lines(/^\s*gem\s+['"]([\w.-]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/), ['Gemfile.lock']],
  [/\.gradle(\.kts)?$/, lines(/^\s*\w*(?:implementation|api|compileOnly|runtimeOnly|kapt|ksp)\w*\s*\(?\s*['"]([\w.-]+:[\w.-]+):([^'"]+)['"]/i), []],
  [/\.csproj$/, lines(/<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?/), []],
];
const major = (v?: string | null) => /(\d+)(?:\.(\d+))?/.exec(v ?? '')?.slice(1);
// Em 0.x, o segundo número é que marca quebra de compatibilidade.
export function isBreaking(from?: string | null, to?: string | null) {
  const [a, b] = [major(from), major(to)];
  return !!a && !!b && (a[0] !== b[0] || (a[0] === '0' && a[1] !== b[1]));
}
export function compareDeps(path: string, before: string | null, after: string | null): DepChange[] | null {
  const read = MANIFESTS.find(([re]) => re.test(path))?.[1];
  if (!read) return null;
  const parse = (text: string | null) => new Map((text ? read(text) : []).map((d) => [`${d.name} ${d.kind}`, d]));
  const [old, now] = [parse(before), parse(after)];
  // a mesma biblioteca pode estar em duas seções (peer e dev); a que só trocou de seção conta como atualizada
  const same = [...old.keys()].filter((k) => now.has(k)), gone = [...old.keys()].filter((k) => !now.has(k)).map((k) => old.get(k)!), fresh = [...now.keys()].filter((k) => !old.has(k)).map((k) => now.get(k)!);
  const pairs: [Dep | undefined, Dep | undefined][] = same.map((k): [Dep, Dep] => [old.get(k)!, now.get(k)!]).filter(([a, b]) => a.version !== b.version);
  for (const b of fresh) {
    const i = gone.findIndex((a) => a.name === b.name);
    pairs.push([i >= 0 ? gone.splice(i, 1)[0] : undefined, b]);
  }
  pairs.push(...gone.map((a): [Dep, undefined] => [a, undefined]));
  return pairs.sort(([a, b], [c, d]) => (b ?? a)!.name.localeCompare((d ?? c)!.name)).map(([a, b]) => {
    const { name, kind } = (b ?? a)!;
    return { name, file: path, kind, from: a?.version ?? null, to: b?.version ?? null, change: !a ? 'added' : !b ? 'removed' : 'updated', breaking: !!a && !!b && isBreaking(a.version, b.version) };
  });
}
// Comandos e versões de runtime do package.json. Os que rodam sozinhos na instalação merecem atenção à parte.
const HOOKS = new Set(['preinstall', 'install', 'postinstall', 'prepare']);
function compareScripts(path: string, before: string | null, after: string | null): ScriptChange[] {
  if (!/(^|\/)package\.json$/.test(path)) return [];
  const [a, b]: Json[] = [before, after].map((t) => (t ? JSON.parse(t) : {}));
  return ['scripts', 'engines'].flatMap((group) => [...new Set([...Object.keys(a[group] ?? {}), ...Object.keys(b[group] ?? {})])].filter((k) => a[group]?.[k] !== b[group]?.[k])
    .map((name) => ({ file: path, group, name, from: a[group]?.[name] ?? null, to: b[group]?.[name] ?? null, onInstall: group === 'scripts' && HOOKS.has(name) && !!b[group]?.[name] })));
}

// ---------- Arquivos ----------
const AREAS: [Area, RegExp][] = [
  ['ci', /(^|\/)(\.github\/(workflows|actions)\/|\.circleci\/|\.gitlab-ci|Jenkinsfile|azure-pipelines|bitbucket-pipelines|\.travis\.yml|\.drone\.yml)/],
  ['database', /(^|\/)(migrations?|db\/migrate|alembic\/versions)\/|(^|\/)schema\.prisma$|\.sql$/i],
  ['deploy', /(^|\/)(Dockerfile|Containerfile|\.dockerignore|Procfile|Chart\.yaml|serverless\.ya?ml|wrangler\.(toml|jsonc?)|vercel\.json|netlify\.toml|fly\.toml|render\.yaml|app\.yaml|cdk\.json|nginx[\w.-]*\.conf)|(^|\/)(docker-)?compose[\w.-]*\.ya?ml$|\.(tf|tfvars|bicep)$|(^|\/)(k8s|kubernetes|helm|charts|terraform|ansible|deploy|infra)\/|\.Dockerfile$/],
  ['build', /(^|\/)((vite|webpack|rollup|rolldown|esbuild|tsup|babel|next|nuxt|svelte|astro|metro|turbo|nx|postcss|tailwind|electron-builder)(\.config)?\.[\w.]+|tsconfig[\w.-]*\.json|angular\.json|Makefile|CMakeLists\.txt|build\.(gradle|gradle\.kts|rs)|settings\.gradle|pom\.xml|\.nvmrc|\.node-version|\.python-version|\.tool-versions|\.babelrc[\w.]*|rust-toolchain(\.toml)?|\.npmrc|pnpm-workspace\.yaml)$/],
];
export const areaOf = (path: string) => AREAS.find(([, re]) => re.test(path))?.[0] ?? null;

// tools: { before(path), after(path), inBase(word), inHead(word), paths() }
export async function infraFacts(files: Pick<PrFile, 'path' | 'previous' | 'status' | 'patch'>[], tools: Tools): Promise<InfraFacts> {
  const areas = files.flatMap((f) => {
    const area = areaOf(f.path);
    return area && !isTest(f.path) && !PROSE.test(f.path) ? [{ area, path: f.path, status: f.status }] : [];
  });

  interface Seen { name: string; added: EnvChange['places']; removed: EnvChange['places'] }
  const seen = new Map<string, Seen>();
  for (const f of files) {
    if (!f.patch || isTest(f.path) || PROSE.test(f.path)) continue;
    for (const l of parsePatch(f.patch).flatMap((h) => h.lines)) {
      if (l.type === 'ctx') continue;
      for (const name of envNames(f.path, l.text)) {
        if (!seen.has(name)) seen.set(name, { name, added: [], removed: [] });
        seen.get(name)![l.type === 'add' ? 'added' : 'removed'].push({ path: f.path, line: l.new ?? null });
      }
    }
  }
  // ponytail: até 60 nomes por PR, cada um com uma ou duas buscas no git
  const env = (await Promise.all([...seen.values()].slice(0, 60).map(async (v): Promise<EnvChange | null> => {
    if (v.added.length && v.removed.length) return null; // a linha mudou, mas a variável já era usada
    const known = v.added.length ? await tools.inBase(v.name) : await tools.inHead(v.name);
    if (known.length) return null;
    const documented = v.added.length ? (await tools.inHead(v.name)).some((r) => SAMPLE.test(r.path) || /\.(md|mdx|rst)$/i.test(r.path)) : false;
    return { name: v.name, change: v.added.length ? 'added' : 'removed', places: v.added.length ? v.added : v.removed, documented };
  }))).filter((v) => v !== null);

  const deps: DepChange[] = [], scripts: ScriptChange[] = [], unread: string[] = [], stale: InfraFacts['stale'] = [];
  const paths = new Set(await tools.paths());
  const changed = new Set(files.map((f) => f.path));
  for (const f of files) {
    const manifest = MANIFESTS.find(([re]) => re.test(f.path));
    if (!manifest || isTest(f.path)) continue;
    const [before, after] = await Promise.all([f.status === 'added' ? null : tools.before(f.previous ?? f.path), f.status === 'removed' ? null : tools.after(f.path)]);
    try {
      const found = compareDeps(f.path, before, after)!;
      deps.push(...found);
      scripts.push(...compareScripts(f.path, before, after));
      // o lock pode estar em qualquer pasta acima, como nos monorepos
      const dirs: string[] = [];
      for (let d = dirname(f.path); ; d = dirname(d)) {
        dirs.push(d);
        if (d === '.' || d === '/') break;
      }
      const locks = dirs.flatMap((d) => manifest[2].map((l) => (d === '.' ? l : `${d}/${l}`))).filter((p) => paths.has(p));
      if (found.length && f.status !== 'removed' && locks.length && !locks.some((l) => changed.has(l))) stale.push({ file: f.path, lock: locks[0] });
    } catch {
      unread.push(f.path); // manifesto inválido ou em formato inesperado: melhor dizer do que calar
    }
  }
  return { env, deps, scripts, areas, stale, unread };
}

// Resumo para o prompt. Só nomes e versões, nunca valores de variáveis.
export function infraText({ env, deps, scripts, areas, stale }: Omit<InfraFacts, 'unread'>) {
  const out = [
    ...env.map((v) => tr('- variável de ambiente {v0}, em {path}', { v0: v.change === 'added' ? `nova: ${v.name}${v.documented ? '' : tr(' (não aparece em .env de exemplo nem na documentação)')}` : tr('não usada mais: {name}', { name: v.name }), path: v.places[0].path })),
    ...deps.slice(0, 100).map((d) => tr('- biblioteca ({kind}) {v1}, em {file}', { kind: d.kind, v1: d.change === 'added' ? `adicionada: ${d.name} ${d.to}` : d.change === 'removed' ? `removida: ${d.name}` : `atualizada: ${d.name} ${d.from} -> ${d.to}`, file: d.file })),
    ...scripts.map((s) => tr('- {v0} "{name}" {v2} em {file}', { v0: s.group === 'scripts' ? tr('comando') : tr('versão de runtime'), name: s.name, v2: s.to === null ? tr('removido') : s.from === null ? tr('adicionado') : tr('alterado'), file: s.file })),
    ...stale.map((s) => tr('- {file} mudou as bibliotecas, mas {lock} não mudou', { file: s.file, lock: s.lock })),
    ...areas.slice(0, 50).map((a) => tr('- arquivo de {area}: {path} ({status})', { area: a.area, path: a.path, status: a.status })),
  ];
  return out.join('\n');
}
