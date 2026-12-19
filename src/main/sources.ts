// Fontes de servidores de linguagem: de onde vêm, como instalar e como iniciar.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, chmod, constants, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { systemEnv } from './git.ts';
import DEFAULTS_JSON from './servers.json' with { type: 'json' };
import type { Failure, Json, Program, ServerSpec, Source } from './types.ts';
import { tr } from '../shared/i18n.ts';

const exec = promisify(execFile);
const DEFAULTS = DEFAULTS_JSON as Source[];
const MAX_DOWNLOAD = 500 * 2 ** 20;

const words = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x);
// Confere e devolve só os campos conhecidos. O arquivo pode ter vindo de outra pessoa.
export function checkSources(list: unknown): Source[] {
  if (!Array.isArray(list)) throw new Error(tr('As fontes precisam ser uma lista.'));
  const names = new Set<string>();
  return list.map((s: Json) => {
    const fail = (why: string) => {
      throw new Error(tr('Fonte "{v0}": {why}', { v0: s?.name ?? tr('sem nome'), why }));
    };
    if (typeof s?.name !== 'string' || !s.name.trim()) fail('falta o nome.');
    if (names.has(s.name) || !names.add(s.name)) fail('nome repetido.');
    if (!words(s.ext) || !s.ext.every((e: string) => /^[\w+-]+$/.test(e))) fail(tr('"ext" deve listar extensões sem ponto, como ["py"].'));
    if (s.local !== undefined && !(Array.isArray(s.local) && s.local.every(words))) fail(tr('"local" deve ser uma lista de comandos, como [["pylsp"]].'));
    if (s.builtin !== undefined && !Object.hasOwn(BUILTIN, s.builtin)) fail('"builtin" desconhecido.');
    if (s.url !== undefined && !(URL.canParse(s.url) && new URL(s.url).protocol === 'https:')) fail('"url" deve usar https.');
    if (s.url !== undefined && !/^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(s.integrity ?? '')) fail(tr('todo download precisa de "integrity", como "sha256-…".'));
    if (s.go !== undefined && !/^[\w.-]+(\/[\w.-]+)+@v[\w.+-]+$/.test(s.go)) fail(tr('"go" deve ser um módulo com versão fixa, como "golang.org/x/tools/gopls@v0.25.0".'));
    if (s.url !== undefined && s.go !== undefined) fail(tr('use "url" ou "go", não os dois.'));
    if ((s.url ?? s.go) !== undefined && !(words(s.command) && s.command.some((c: string) => c.includes('{dir}')))) fail(tr('"command" precisa indicar o programa instalado com {dir}.'));
    if (!s.local?.length && !s.builtin && !s.url && !s.go) fail(tr('informe "local", "url" ou "go".'));
    const { name, ext, risky, local, builtin, url, integrity, go, command } = s;
    return JSON.parse(JSON.stringify({ name, ext: ext.map((e: string) => e.toLowerCase()), risky: risky === true || undefined, local, builtin, url, integrity, go, command }));
  });
}

// Guarda só as diferenças, para as fontes não editadas continuarem recebendo as versões novas do app.
export const diffSources = (list: Source[]) => ({
  changed: list.filter((s) => JSON.stringify(s) !== JSON.stringify(checkSources(DEFAULTS).find((d) => d.name === s.name))),
  removed: DEFAULTS.map((d) => d.name).filter((n) => !list.some((s) => s.name === n)),
});
export function mergeSources({ changed = [], removed = [] }: { changed?: unknown; removed?: string[] } = {}, base: unknown = DEFAULTS) {
  const own = new Map(checkSources(changed).map((s) => [s.name, s]));
  const list = checkSources(base).filter((s) => !removed.includes(s.name)).map((s) => {
    const mine = own.get(s.name);
    own.delete(s.name);
    return mine ?? s;
  });
  return [...own.values(), ...list]; // as acrescentadas têm prioridade sobre as padrão
}

// O TypeScript vem com o app. Nunca o do repositório: uma PR poderia trazer o próprio executável.
async function typescript(): Promise<Program> {
  // no pacote ele vai em extraResources: o electron-builder tira de node_modules os .d.ts de que o servidor precisa
  const dir = import.meta.dirname.includes('app.asar') ? join(process.resourcesPath, 'typescript') : dirname(createRequire(import.meta.url).resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`));
  return { command: [join(dir, 'lib/tsc'), '--lsp', '--stdio'] };
}
const AS_NODE = { ELECTRON_RUN_AS_NODE: '1' }; // o Electron faz o papel do Node
// Aproveita o que acompanha a extensão do editor.
async function intelephense(): Promise<Program | undefined> {
  for (const editor of ['.vscode-oss', '.vscode', '.cursor', '.windsurf']) {
    const dir = join(homedir(), editor, 'extensions');
    const name = (await readdir(dir).catch(() => [])).filter((n) => n.startsWith('bmewburn.vscode-intelephense-client-')).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (name) return { command: [process.execPath, join(dir, name, 'node_modules/intelephense/lib/intelephense.js'), '--stdio'], env: AS_NODE };
  }
}
const BUILTIN: Record<string, () => Promise<Program | undefined>> = { typescript, intelephense };

const runnable = (file: string) => access(file, constants.X_OK).then(() => file, () => null);
export async function which(bin: string) {
  if (isAbsolute(bin)) return runnable(bin);
  const dirs = [...(process.env.PATH ?? '').split(delimiter), ...['.local/bin', 'go/bin', '.cargo/bin', '.local/share/nvim/mason/bin'].map((d) => join(homedir(), d))];
  // só caminhos absolutos: "." no PATH apontaria para o código da PR
  for (const dir of dirs.filter(isAbsolute)) {
    const found = await runnable(join(dir, bin));
    if (found) return found;
  }
  return null;
}

// O nome da pasta muda com a versão: editar a fonte pede uma instalação nova.
const folder = (s: Source, base: string) => join(base, `${s.name.replace(/[^\w-]+/g, '-')}-${createHash('sha256').update(s.go ?? `${s.url} ${s.integrity}`).digest('hex').slice(0, 12)}`);
const installed = (s: Source, base: string): Program & { file: string } => {
  const dir = folder(s, base);
  const command = s.command!.map((c) => c.replaceAll('{dir}', dir));
  return command[0] === '{node}' ? { command: [process.execPath, ...command.slice(1)], env: AS_NODE, file: command[1] } : { command, file: command[0] };
};

// { command, env, from } ou null. O que já está na máquina vem antes do que o app instalou.
export async function locate(s: Source, base: string): Promise<(Program & Pick<ServerSpec, 'from'>) | null> {
  for (const [bin, ...args] of s.local ?? []) {
    const found = await which(bin);
    if (found) return { command: [found, ...args], from: 'local' };
  }
  const own = s.builtin && (await BUILTIN[s.builtin]().catch(() => null));
  if (own && (await which(own.command[0]))) return { ...own, from: 'builtin' };
  if (!s.url && !s.go) return null;
  const { file, ...spec } = installed(s, base);
  return (await access(file).then(() => true, () => false)) ? { ...spec, from: 'installed' } : null;
}

async function download({ url = '', integrity = '' }: Source) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok) throw new Error(tr('O download falhou ({status}).', { status: res.status }));
  if (Number(res.headers.get('content-length')) > MAX_DOWNLOAD) throw new Error(tr('O arquivo é grande demais.'));
  const data = Buffer.from(await res.arrayBuffer());
  const [algorithm, expected] = [integrity.slice(0, 6), integrity.slice(7)];
  if (createHash(algorithm).update(data).digest('base64') !== expected) throw new Error(tr('O arquivo baixado não confere com a integridade informada na fonte. Nada foi instalado.'));
  return data;
}

export async function install(s: Source, base: string) {
  if (!s.url && !s.go) throw new Error(tr('Esta fonte não tem instalação automática. Instale o programa pelo seu sistema.'));
  await mkdir(base, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(base, '.tmp-')); // só vai para o lugar definitivo depois de completo
  try {
    if (s.go) {
      const go = await which('go');
      if (!go) throw new Error(tr('Para instalar este servidor, é preciso ter o Go na máquina.'));
      await exec(go, ['install', s.go], { cwd: tmp, env: { ...systemEnv(), GOBIN: tmp }, timeout: 10 * 60_000, maxBuffer: 2 ** 24 }).catch((e: Failure) => {
        throw new Error(`go install falhou: ${(e.stderr || e.message).trim().slice(-500)}`);
      });
    } else {
      const data = await download(s);
      const { pathname } = new URL(s.url!);
      if (/\.(tgz|tar\.\w+|zip)$/.test(pathname)) {
        const file = join(tmp, 'pacote');
        await writeFile(file, data);
        await (pathname.endsWith('.zip') ? exec('unzip', ['-q', file, '-d', tmp]) : exec('tar', ['-xf', file, '--no-same-owner', '-C', tmp]));
        await rm(file);
      } else {
        await writeFile(join(tmp, 'server'), pathname.endsWith('.gz') ? gunzipSync(data, { maxOutputLength: MAX_DOWNLOAD }) : data);
        await chmod(join(tmp, 'server'), 0o700);
      }
    }
    const dir = folder(s, base);
    await access(installed(s, base).file.replace(dir, tmp)).catch(() => {
      throw new Error(tr('O pacote não contém o programa indicado em "command".'));
    });
    await rm(dir, { recursive: true, force: true });
    await rename(tmp, dir);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
}
export const uninstall = (s: Source, base: string) => rm(folder(s, base), { recursive: true, force: true });
