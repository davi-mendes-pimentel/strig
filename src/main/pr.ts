// O que vale para qualquer provedor de código.
import { createHash } from 'node:crypto';
import { isTest } from '../shared/patch.ts';
import { branchUrl, prUrl } from '../shared/repo.ts';
import type { Log, PrFile, PrStatus, RawFile, ReviewInput, Target } from '../shared/types.ts';
import type { Meta, PrBase } from './types.ts';
import { tr } from '../shared/i18n.ts';

// Gerados/minificados: gastam tokens sem agregar à revisão. A UI lista o que ficou de fora.
const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|\.min\.(js|css)$|\.map$/;

// Arquivos novos já estão inteiros no diff, removidos não existem na PR e, em texto corrido (ex.: changelog), o diff basta.
const PROSE = /\.(md|mdx|txt|rst|adoc|csv|svg)$/i;
export const needsSource = (f: PrFile) => !f.omitted && !PROSE.test(f.path) && !!f.patch && !['added', 'removed'].includes(f.status);

export const isGenerated = (path: string) => GENERATED.test(path);
const omittedReason = (f: RawFile) =>
  isGenerated(f.path) ? tr('arquivo gerado') : f.binary ? tr('binário') : !f.patch && f.status !== 'renamed' ? tr('sem mudança de conteúdo') : null;

// Uma PR ({ repo, number }), uma branch ainda sem PR ({ repo, branch }) ou algo desta máquina ({ repo, branch, local }).
export const targetId = ({ repo, number, branch, local }: Target) => (local ? `${repo}, ${local === 'work' ? tr('alterações locais') : local === 'branch' ? `branch local ${branch}` : local.slice(0, 13)}` : number ? `${repo}#${number}` : `${repo}@${branch}`);

// meta: { title, body, user: { login }, state, merged, draft, base: { ref, sha }, head: { ref, sha } }
export function toPr(ref: Target, meta: Meta, files: RawFile[]): PrBase {
  const { repo, number, branch, local } = ref;
  const sum = (key: 'additions' | 'deletions') => files.reduce((n, f) => n + f[key], 0);
  return {
    id: targetId(ref),
    repo,
    number,
    branch,
    local,
    url: local ? null : number ? prUrl(repo, number) : branchUrl(repo, branch!),
    title: meta.title,
    body: meta.body ?? '',
    author: meta.user?.login ?? tr('desconhecido'),
    state: meta.merged ? 'merged' : meta.draft && meta.state === 'open' ? 'draft' : ((meta.state ?? 'branch') as PrStatus),
    base: meta.base.ref,
    head: meta.head.ref,
    sha: meta.head.sha,
    additions: sum('additions'),
    deletions: sum('deletions'),
    files: describeFiles(files),
  };
}

export const describeFiles = (files: RawFile[]): PrFile[] => files.map((f) => ({ ...f, hash: createHash('sha256').update(f.patch ?? `${f.status}:${f.previous ?? ''}`).digest('hex').slice(0, 16), omitted: omittedReason(f), test: isTest(f.path) }));

const EVENTS = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES'];
export function checkReview({ event, body, comments }: ReviewInput) {
  if (!EVENTS.includes(event)) throw new Error(tr('Tipo de revisão inválido.'));
  if (event === 'COMMENT' && !body.trim() && !comments.length) throw new Error(tr('Escreva um resumo ou ao menos um comentário.'));
}

// Tira horário e cores, e recorta em volta do primeiro erro: { lines, focus, cut }
export function cleanLog(text: string, before = 1500, after = 500): Log {
  // eslint-disable-next-line no-control-regex
  const all = text.replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').slice(0, 2000));
  const error = all.findIndex((l) => l.startsWith('##[error]'));
  const focus = error >= 0 ? error : all.length - 1;
  const from = Math.max(0, focus - before);
  const lines = all.slice(from, focus + after);
  return { lines, focus: focus - from, cut: all.length - lines.length };
}
