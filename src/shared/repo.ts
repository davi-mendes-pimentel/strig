import type { PlaceId } from './types.ts';
import { tr } from './i18n.ts';

// Onde fica cada repositório. Um do GitHub é "dono/nome"; os dos outros provedores levam o nome do provedor na frente: "bitbucket:dono/nome".
export const PLACES: Record<PlaceId, { name: string; host: string; pr: string; branch: string; commit: string }> = {
  github: { name: 'GitHub', host: 'github.com', pr: 'pull', branch: 'tree', commit: 'commit' },
  bitbucket: { name: 'Bitbucket', host: 'bitbucket.org', pr: 'pull-requests', branch: 'branch', commit: 'commits' },
};

export function place(repo: string) {
  const [, prefix, path] = /^(?:([a-z]+):)?([\w.-]+\/[\w.-]+)$/.exec(repo) ?? [];
  const id = (prefix ?? 'github') as PlaceId;
  if (!path || prefix === 'github' || !Object.hasOwn(PLACES, id)) throw new Error(tr('Repositório inválido.'));
  return { id, path, ...PLACES[id], url: `https://${PLACES[id].host}/${path}` };
}
const link = (kind: 'pr' | 'branch' | 'commit', repo: string, what: string | number) => {
  const p = place(repo);
  return `${p.url}/${p[kind]}/${String(what).split('/').map(encodeURIComponent).join('/')}`;
};
export const prUrl = (repo: string, number: number | string) => link('pr', repo, number);
export const branchUrl = (repo: string, branch: string) => link('branch', repo, branch);
export const commitUrl = (repo: string, sha: string) => link('commit', repo, sha);

// "https://github.com/dono/repo/pull/12/files" -> { repo, number }
export function parsePrUrl(input: string) {
  for (const [id, p] of Object.entries(PLACES)) {
    const m = new RegExp(`^(?:https?://)?(?:www\\.)?${p.host.replace('.', '\\.')}/([\\w.-]+/[\\w.-]+)/${p.pr}/(\\d+)(?:[/?#].*)?$`).exec(String(input).trim());
    if (m) return { repo: id === 'github' ? m[1] : `${id}:${m[1]}`, number: Number(m[2]) };
  }
  throw new Error(tr('URL inválida. Use o endereço de uma pull request, como {v0}', { v0: Object.entries(PLACES).map(([, p]) => `https://${p.host}/dono/repo/${p.pr}/123`).join(' ou ') }));
}
