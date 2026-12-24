import { execFile, spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { MODELS } from './analyze.ts';
import { systemEnv } from './git.ts';
import type { ClaudeCode, ProgressStep } from '../shared/types.ts';
import type { Answer, AskOptions, Json, OnProgress, Task } from './types.ts';
import { tr } from '../shared/i18n.ts';

const exec = promisify(execFile);
const MAX_STDIN = 10 * 2 ** 20; // limite do próprio `claude -p`
const EXTENSIONS = ['.vscode', '.vscode-oss', '.vscode-insiders', '.cursor', '.windsurf'].map((d) => join(homedir(), d, 'extensions'));

// Sem a chave de API, para usar a assinatura; sem o estado de uma sessão do Claude Code que tenha aberto o Strig.
function claudeEnv() {
  const env = systemEnv();
  for (const k of Object.keys(env)) {
    if (/^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION)$/.test(k) || (k.startsWith('CLAUDE_CODE_') && k !== 'CLAUDE_CODE_OAUTH_TOKEN')) delete env[k];
  }
  return env;
}

export const newestExtension = (names: string[]) =>
  names.filter((n) => /^anthropic\.claude-code-\d/.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];

// Instalação própria primeiro; depois, o binário que acompanha a extensão do editor.
async function candidates() {
  const found = ['claude', join(homedir(), '.local/bin/claude'), join(homedir(), '.claude/local/claude')];
  for (const dir of EXTENSIONS) {
    const name = newestExtension(await readdir(dir).catch(() => []));
    if (name) found.push(join(dir, name, 'resources/native-binary/claude'));
  }
  return found;
}

// { bin, loggedIn, plan } ou null se não houver Claude Code utilizável.
export async function findClaudeCode(): Promise<ClaudeCode | null> {
  for (const bin of await candidates()) {
    // `auth status` sai com código 1 quando não há login, mas ainda escreve o JSON
    const { stdout } = await exec(bin, ['auth', 'status'], { env: claudeEnv(), timeout: 15_000 }).catch((e: { stdout: string }) => e);
    try {
      const s = JSON.parse(stdout);
      return { bin, loggedIn: s.loggedIn === true, plan: s.subscriptionType ?? null };
    } catch {
      // não instalado ou quebrado: tenta o próximo
    }
  }
  return null;
}

// Interpreta as linhas de `--output-format stream-json`.
export function createParser(onProgress: OnProgress) {
  let chars = 0;
  let result: Json, limits: Json;
  const searches: string[] = [], links = new Map<string, string>();
  return {
    line(text: string) {
      let m: Json;
      try {
        m = JSON.parse(text);
      } catch {
        return;
      }
      const json = m.type === 'stream_event' && m.event?.delta?.partial_json;
      if (json) onProgress((chars += json.length));
      for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
        if (m.type === 'assistant' && c.type === 'tool_use' && c.name !== 'StructuredOutput') {
          if (c.name === 'WebSearch' && c.input?.query) searches.push(c.input.query);
          onProgress(chars, { tool: c.name, on: c.input?.file_path ?? c.input?.pattern ?? c.input?.query ?? '' } satisfies ProgressStep);
        }
        // endereços que a busca devolveu de fato; os citados na resposta são conferidos contra eles
        if (m.type === 'user' && c.type === 'tool_result') for (const [, title, url] of JSON.stringify(c.content).replaceAll('\\"', '"').matchAll(/"title":"((?:[^"\\]|\\.)*)","url":"(https?:[^"\\]+)"/g)) links.set(url, title);
      }
      if (m.type === 'rate_limit_event') limits = m.rate_limit_info?.unifiedWindows;
      if (m.type === 'result') result = m;
    },
    finish(stderr: string): Answer {
      if (!result) throw new Error(tr('O Claude Code terminou sem resposta. {v0}', { v0: stderr.trim().slice(-500) }));
      if (result.is_error || !result.structured_output) throw new Error(tr('O Claude Code não concluiu a análise: {v0}', { v0: result.result || result.errors?.join('; ') || result.subtype }));
      const u = result.usage ?? {};
      const percent = (w: Json) => (typeof w?.utilization === 'number' ? Math.round(w.utilization * 100) : null);
      return {
        review: result.structured_output,
        searches,
        links,
        usage: {
          model: Object.entries<Json>(result.modelUsage ?? {}).sort(([, a], [, b]) => b.outputTokens - a.outputTokens)[0]?.[0] ?? 'Claude',
          input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
          cached: u.cache_read_input_tokens ?? 0, // cada consulta ao repositório relê a conversa do cache
          output: u.output_tokens ?? 0,
          cost: null,
          plan: { fiveHour: percent(limits?.five_hour), week: percent(limits?.seven_day) },
        },
      };
    },
  };
}

export async function analyzeWithClaudeCode(bin: string, { system, schema, prompt, effort, cwd = tmpdir(), tools = [], dirs = [] }: Task, model: string, { signal, onProgress }: AskOptions) {
  if (!Object.hasOwn(MODELS, model)) throw new Error(tr('Modelo desconhecido.'));
  if (Buffer.byteLength(prompt) > MAX_STDIN) throw new Error(tr('A PR é grande demais para o Claude Code. Tente sem o código completo.'));
  // Sem configurações, hooks ou MCPs do repositório. Sem `tools`, o Claude só lê o texto enviado; com elas, o próprio
  // Claude Code nega leituras fora de `cwd` e de `dirs`, inclusive por link simbólico.
  const args = ['-p', '--model', model, '--effort', effort, '--system-prompt', system, '--json-schema', JSON.stringify(schema),
    '--tools', tools.join(','), ...dirs.flatMap((d) => ['--add-dir', d]), ...(tools.includes('WebSearch') ? ['--allowedTools', 'WebSearch'] : []), '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  const child = spawn(bin, args, { cwd, env: claudeEnv(), signal });
  const parser = createParser(onProgress);
  let stderr = '';
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
  child.stdin.on('error', () => {}); // se o processo morrer antes de ler tudo, o erro vem do encerramento
  createInterface({ input: child.stdout }).on('line', parser.line);
  const closed = new Promise<unknown>((resolve, reject) => {
    child.on('error', (e) => reject(e.name === 'AbortError' ? new Error(tr('Análise cancelada.')) : e));
    child.on('close', resolve);
  });
  child.stdin.end(prompt);
  await closed;
  return parser.finish(stderr);
}
