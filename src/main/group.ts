// Análise em grupo: várias PRs, de um ou mais repositórios, num contexto só. O foco é o que só aparece olhando o conjunto.
import { createHash } from 'node:crypto';
import { diffText, FINDING, list, obj, oneOf, str } from './analyze.ts';
import type { GroupItem, GroupReview, Target } from '../shared/types.ts';
import type { Json, OpenPr, Task } from './types.ts';
import { lang, tr } from '../shared/i18n.ts';

export const MAX_GROUP = 8;

// Mesma seleção, mesmo grupo: analisar de novo substitui o anterior.
export const groupId = (items: Target[]) => createHash('sha256').update(items.map(({ repo, number, branch, local }) => JSON.stringify([repo.toLowerCase(), number ?? null, branch ?? null, local ?? null])).sort().join('\n')).digest('hex').slice(0, 16);
export const sameItem = (a: Target, b: Target) => a.repo.toLowerCase() === b.repo.toLowerCase() && (a.number ?? null) === (b.number ?? null) && (a.branch ?? null) === (b.branch ?? null) && (a.local ?? null) === (b.local ?? null);

const SCHEMA = obj({
  summary: str(tr('Como as PRs se encaixam: o que cada uma faz no conjunto e o que depende do quê, em 2 a 6 frases')),
  order: str(tr('Em que ordem mesclar e implantar, e por quê; diga se a ordem não importa')),
  risk: oneOf('low', 'medium', 'high'),
  findings: list(obj({ pr: { type: 'integer', description: tr('Número da PR, no atributo indice, em que o problema deve ser corrigido') }, ...(FINDING as { properties: Record<string, Json> }).properties })),
});

const SYSTEM = (access: boolean) => lang() === 'en'
  ? `You are a senior engineer reviewing a set of pull requests that will ship together, possibly in different repositories. Write in English, directly, keeping code identifiers as they are.

You receive, for each PR, its metadata and diff inside <pr indice="N">. ${access ? 'Each PR, at its own version, is in the folder given in its <pasta> tag; you may read and search them with Read, Grep and Glob (absolute paths). Before reporting a problem that crosses PRs, confirm it in the code.' : 'The rest of the repositories is not available; when a conclusion depends on code you did not receive, say so in the text.'}

- summary: how the PRs fit together: what each one does in the whole and what depends on what.
- order: in what order to merge and deploy them and why, including migrations, flags and compatibility while only some are deployed.
- risk: the risk of shipping the set.
- findings: above all, problems that only show up when looking at the PRs together: API contracts, events, messages or types changed on one side and not on the other; renamed or removed fields still used elsewhere; migrations and code in the wrong order; shared library versions; flows that cross repositories; breakage while only part of the set is deployed. Also report serious bugs in any single PR. In pr, the index of the PR where the problem should be fixed; file and line belong to that PR, with the line in the new version computed from the @@ headers. Mention the other PRs involved in detail. In domain, a short name for the area. Do not report style or praise. An empty list is a valid answer.`
  : `Você é um engenheiro sênior revisando um conjunto de pull requests que serão entregues juntas, possivelmente em repositórios diferentes. Escreva em português, de forma direta, mantendo identificadores de código como estão.

Você recebe, para cada PR, os metadados e o diff dentro de <pr indice="N">. ${access ? 'Cada PR, na versão dela, está na pasta indicada na tag <pasta>; você pode lê-las e buscá-las com Read, Grep e Glob (caminhos absolutos). Antes de relatar um problema que cruza PRs, confirme no código.' : 'O restante dos repositórios não está disponível; quando uma conclusão depender de código que você não recebeu, diga isso no texto.'}

- summary: como as PRs se encaixam: o que cada uma faz no conjunto e o que depende do quê.
- order: em que ordem mesclar e implantar, e por quê, incluindo migrações, flags e compatibilidade enquanto só parte estiver implantada.
- risk: o risco de entregar o conjunto.
- findings: acima de tudo, problemas que só aparecem olhando as PRs juntas: contratos de API, eventos, mensagens ou tipos que mudaram de um lado e não do outro; campos renomeados ou removidos que ainda são usados em outro lugar; migrações e código fora de ordem; versões de bibliotecas compartilhadas; fluxos que cruzam repositórios; quebras enquanto só parte do conjunto estiver implantada. Relate também bugs graves de cada PR. Em pr, o índice da PR em que o problema deve ser corrigido; file e line são dessa PR, com a linha na versão nova calculada pelos cabeçalhos @@. Cite as outras PRs envolvidas em detail. Em domain, um nome curto para a área. Não relate estilo nem elogios. Uma lista vazia é uma resposta válida.`;

const label = (p: OpenPr) => (p.local ? tr('Código que ainda só existe na máquina do autor: {title}', { title: p.title }) : p.branch ? tr('Branch ainda sem PR: {branch}', { branch: p.branch }) : tr('PR #{number}: {title}', { number: p.number, title: p.title }));

// `roots`: a pasta com a cópia de cada PR, na mesma ordem, quando o Claude pode ler o código.
export function groupTask(prs: OpenPr[], roots?: string[]): Task {
  const parts = prs.map((p, i) => `<pr indice="${i + 1}">\n${tr('Repositório: {repo}', { repo: p.repo })}\n${label(p)}\n${tr('Autor: {author}', { author: p.author })}\n${tr('Branches: {head} -> {base}', { head: p.head, base: p.base })}${roots ? `\n<pasta>${roots[i]}</pasta>` : ''}\n\n<descricao>\n${p.body ?? ''}\n</descricao>\n\n<diff>\n${diffText(p.files).join('\n\n')}\n</diff>\n</pr>`);
  return {
    system: SYSTEM(!!roots), schema: SCHEMA, effort: 'high',
    prompt: `${parts.join('\n\n')}\n\n${tr('Analise estas {n} PRs como um conjunto.', { n: prs.length })}`,
    ...(roots && { cwd: roots[0], tools: ['Read', 'Grep', 'Glob'], dirs: roots.slice(1) }),
  };
}

// A resposta vem do modelo: só passa o que aponta para uma PR do grupo.
export function cleanGroup(review: Json, items: GroupItem[]): GroupReview {
  const risk = ['low', 'medium', 'high'].includes(review?.risk) ? review.risk : 'medium';
  const findings = (Array.isArray(review?.findings) ? review.findings : []).filter((f: Json) => Number.isInteger(f?.pr) && f.pr >= 1 && f.pr <= items.length && typeof f.title === 'string').map((f: Json) => ({ ...f, pr: f.pr - 1 }));
  return { summary: String(review?.summary ?? ''), order: String(review?.order ?? ''), risk, findings };
}
