// Cliente LSP mínimo e os servidores conhecidos.
import { execFile, spawn } from 'node:child_process';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { systemEnv } from './git.ts';
import { locate, which } from './sources.ts';
import type { ServerInfo } from '../shared/types.ts';
import type { Json, ServerSpec, Source } from './types.ts';
import { tr } from '../shared/i18n.ts';

const exec = promisify(execFile);
const LANGUAGE: Record<string, string> = { ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', py: 'python', pyi: 'python', rs: 'rust', h: 'c', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', rb: 'ruby', kt: 'kotlin', cs: 'csharp' };
export const extOf = (path: string) => extname(path).slice(1).toLowerCase();

let sandboxed: Promise<string | null> | undefined;
// Sem rede e com o disco só para leitura, exceto o cache do servidor.
const jail = (cache: string) => ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--bind', cache, cache, '--unshare-net', '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session'];
const canSandbox = () => (sandboxed ??= which('bwrap').then(async (bin) => (bin ? exec(bin, ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--unshare-pid', 'true']).then(() => bin, () => null) : null)));

// { name, command, env, bwrap } para a extensão, ou null se não há servidor utilizável. `base`: pasta dos instalados.
export async function serverFor(ext: string, sources: Source[], base: string): Promise<ServerSpec | null> {
  for (const source of sources) {
    if (!source.ext.includes(ext)) continue;
    const bwrap = await canSandbox();
    // `risky`: pode executar ferramentas configuradas pelo próprio repositório; só roda com isolamento
    const found = source.risky && !bwrap ? null : await locate(source, base);
    if (found) return { name: source.name, ...found, bwrap };
  }
  return null;
}
export async function serverStatus(sources: Source[], base: string): Promise<{ sandbox: boolean; servers: ServerInfo[] }> {
  const sandbox = !!(await canSandbox());
  return { sandbox, servers: await Promise.all(sources.map(async (s) => ({ name: s.name, ext: s.ext, from: (await locate(s, base))?.from ?? null, installable: !!(s.url || s.go), origin: s.url ?? s.go, blocked: !!s.risky && !sandbox }))) };
}

// Mensagens do protocolo: cabeçalho com o tamanho em bytes, linha em branco, JSON.
export function createReader(onMessage: (message: Json) => void) {
  let buffer: Buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      const size = Number(/content-length: *(\d+)/i.exec(buffer.toString('latin1', 0, end))?.[1]);
      if (!Number.isInteger(size)) throw new Error(tr('Resposta inválida do servidor de linguagem.'));
      if (buffer.length < end + 4 + size) return;
      const body = buffer.toString('utf8', end + 4, end + 4 + size);
      buffer = buffer.subarray(end + 4 + size);
      onMessage(JSON.parse(body));
    }
  };
}

export async function startServer({ name, command, env, bwrap }: ServerSpec, root: string, cache: string) {
  const [bin, ...args] = bwrap ? [bwrap, ...jail(cache), ...command] : command;
  const full: NodeJS.ProcessEnv = { ...systemEnv(), ...env, XDG_CACHE_HOME: cache, TMPDIR: cache, GOCACHE: join(cache, 'go'), GOTOOLCHAIN: 'local', GOPROXY: 'off', CARGO_NET_OFFLINE: 'true', CARGO_TARGET_DIR: join(cache, 'cargo') };
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN', 'ANTHROPIC_API_KEY']) delete full[key];
  const child = spawn(bin, args, { cwd: root, env: full, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, { resolve(value: Json): void; reject(error: Error): void }>();
  let next = 0, dead: Error | null = null;
  const fail = (error: Error) => {
    dead ??= error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  const send = (message: Json) => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  child.on('error', fail);
  child.on('exit', () => fail(new Error(tr('O servidor de {name} encerrou.', { name }))));
  child.stdin.on('error', () => {});
  const read = createReader((m) => {
    if (m.method) {
      // pedidos do servidor (configuração, progresso) travam se ficarem sem resposta
      if (m.id != null) send({ id: m.id, result: m.method === 'workspace/configuration' ? m.params.items.map(() => null) : null });
      return;
    }
    const call = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) call?.reject(new Error(m.error.message));
    else call?.resolve(m.result);
  });
  child.stdout.on('data', (chunk) => {
    try {
      read(chunk);
    } catch (e) {
      fail(e as Error);
      child.kill();
    }
  });
  const request = (method: string, params: Json, ms = 30_000) => new Promise<Json>((resolve, reject) => {
    if (dead) return reject(dead);
    const id = ++next;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(tr('O servidor de {name} demorou demais.', { name })));
    }, ms);
    const done = <V>(fn: (value: V) => void) => (value: V) => (clearTimeout(timer), fn(value));
    pending.set(id, { resolve: done(resolve), reject: done(reject) });
    send({ id, method, params });
  });

  const uri = pathToFileURL(root).href;
  try {
    await request('initialize', {
      processId: null, rootUri: uri, workspaceFolders: [{ uri, name: 'pr' }],
      initializationOptions: { storagePath: cache, globalStoragePath: cache, disableAutomaticTypingAcquisition: true, cargo: { buildScripts: { enable: false } }, procMacro: { enable: false }, checkOnSave: false },
      capabilities: { textDocument: { hover: { contentFormat: ['markdown', 'plaintext'] }, definition: { linkSupport: true }, references: {}, documentSymbol: { hierarchicalDocumentSymbolSupport: true }, synchronization: {} }, workspace: { configuration: true, workspaceFolders: true }, general: { positionEncodings: ['utf-16'] } },
    });
  } catch (e) {
    child.kill();
    throw e;
  }
  send({ method: 'initialized', params: {} });

  const opened = new Set<string>();
  return {
    name,
    alive: () => !dead,
    request,
    open(path: string, text: string) {
      const fileUri = pathToFileURL(path).href;
      if (!opened.has(fileUri)) send({ method: 'textDocument/didOpen', params: { textDocument: { uri: fileUri, languageId: LANGUAGE[extOf(path)] ?? extOf(path), version: 1, text } } });
      opened.add(fileUri);
      return { uri: fileUri };
    },
    stop: () => child.kill(),
  };
}
