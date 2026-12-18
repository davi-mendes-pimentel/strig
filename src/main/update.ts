// Atualização de uma análise: o Claude recebe só o que mudou e o resultado é juntado à análise anterior.
import { parsePatch, shiftLine } from '../shared/patch.ts';
import type { Chore, Finding, Flow, Goal, Patched, Review, Severity } from '../shared/types.ts';
import type { Json, Update } from './types.ts';
import { tr } from '../shared/i18n.ts';

export { shiftLine };

// Leva os problemas já apontados para a versão nova. `key` mantém a identidade, para um problema dispensado continuar dispensado.
export function carryFindings(findings: Finding[], files: Patched[]): Finding[] {
  return findings.map(({ isNew, ...f }) => {
    const changed = files.find((x) => x.previous === f.file || x.path === f.file);
    const move = (line: number | null) => (line && changed ? (changed.status === 'removed' ? null : shiftLine(parsePatch(changed.patch), line)) : line);
    return {
      ...f,
      key: f.key ?? `${f.file}:${f.line}:${f.title}`,
      file: changed?.path ?? f.file,
      line: move(f.line),
      ...(f.end && { end: move(f.end) }),
    };
  });
}

// Leva para a versão nova os trechos de cada objetivo. O que os commits novos reescreveram volta classificado pelo modelo.
export function carryGoals(goals: Goal[] | undefined, files: Patched[]) {
  return (goals ?? []).map((g) => ({ ...g, parts: g.parts.flatMap((p) => {
    const changed = files.find((x) => x.previous === p.file || x.path === p.file);
    if (!changed) return [p];
    if (changed.status === 'removed') return [];
    if (p.start == null) return [{ ...p, file: changed.path }];
    const hunks = parsePatch(changed.patch);
    const last = Math.min(p.end ?? p.start, p.start + 5000);
    const kept: (number | null)[] = [];
    for (let n = p.start; n <= last; n++) kept.push(shiftLine(hunks, n));
    const lines = kept.filter((n): n is number => !!n);
    return lines.length ? [{ file: changed.path, start: lines[0], end: lines.at(-1)! }] : [];
  }) }));
}

// Como os objetivos, mas sem arredondar: o que os commits novos tocaram perde a marca, pois pode ter mudado o comportamento.
export function carryChores(chores: Chore[] | undefined, files: Patched[]): Chore[] {
  return (chores ?? []).flatMap((c) => {
    const changed = files.find((x) => x.previous === c.file || x.path === c.file);
    if (!changed) return [c];
    if (changed.status === 'removed') return [];
    if (!changed.patch) return [{ ...c, file: changed.path }]; // só mudou de nome
    const hunks = parsePatch(changed.patch), out: Chore[] = [];
    // ponytail: até 5.000 linhas por trecho; o resto só perde a marca
    const from = c.start ?? 1, last = Math.min(c.start == null ? Infinity : (c.end ?? c.start), from + 5000);
    for (let n = from; n <= last; n++) {
      const line = shiftLine(hunks, n), open = out.at(-1);
      if (!line) continue;
      if (open && open.end === line - 1) open.end = line;
      else out.push({ ...c, file: changed.path, start: line, end: line });
    }
    return out;
  });
}

const WEIGHT: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

// Problemas antigos que o modelo não citou são mantidos: só sai da lista o que ele declarou resolvido.
export function mergeReview({ review, findings, goals = [], chores = [], since, date, commits }: Pick<Update, 'review' | 'findings' | 'since' | 'date' | 'commits'> & { goals?: Goal[]; chores?: Chore[] }, delta: Json): Review {
  const { changes, resolved, removed_flows, flows, findings: found, ...rest } = delta as Review & { changes: string; resolved: number[]; removed_flows: string[]; flows: Flow[] };
  const gone = new Set(resolved);
  const replaced = new Set([...removed_flows, ...flows.map((f) => f.name)]);
  return {
    ...rest,
    ...(rest.goals && { goals: rest.goals.map((g) => ({ ...g, parts: [...g.parts, ...(goals.find((o) => o.id === g.id)?.parts ?? [])] })) }),
    // a análise anterior não classificava: marcar só os commits novos daria uma porcentagem enganosa
    chores: review.chores && [...(rest.chores ?? []), ...chores],
    findings: [...found.map((f) => ({ ...f, isNew: true })), ...findings.filter((_, i) => !gone.has(i + 1))].sort((a, b) => WEIGHT[a.severity] - WEIGHT[b.severity]),
    flows: [...flows, ...review.flows.filter((f) => !replaced.has(f.name))],
    update: { since, date, commits: commits.length, changes, resolved: findings.filter((_, i) => gone.has(i + 1)) },
  };
}

// Commits novos sem mudança de conteúdo (ex.: rebase): nada a perguntar ao modelo.
export const unchanged = ({ review }: Pick<Update, 'review'>) => ({ ...review, ...(review.goals && { goals: review.goals.map((g) => ({ ...g, parts: [] })) }), chores: [], findings: [], flows: [], removed_flows: [], resolved: [], changes: tr('Os commits novos não mudaram o conteúdo da PR.') });
