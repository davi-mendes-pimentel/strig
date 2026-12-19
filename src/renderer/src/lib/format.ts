import { CircleCheck, CircleDashed, CircleX, Eye, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Laptop, type LucideIcon } from 'lucide-react';
import type { PrItem, PrStatus, Target, Usage } from '../../../shared/types.ts';
import { locale, tr } from '../../../shared/i18n.ts';

// Onde você está na revisão da PR: o que enviou ao servidor vale mais que o que fez só aqui.
export function progressOf({ verdict, verdictSha, sha, touched }: PrItem): { icon: LucideIcon; label: string; cls: string } {
  const newer = !!verdictSha && !!sha && verdictSha !== sha;
  if (verdict === 'approved') return { icon: CircleCheck, label: newer ? tr('Aprovada antes dos commits novos') : tr('Aprovada'), cls: newer ? 'warn' : 'ok' };
  if (verdict === 'changes') return { icon: CircleX, label: newer ? tr('Mudanças pedidas, com commits novos') : tr('Mudanças pedidas'), cls: newer ? 'warn' : 'bad' };
  if (verdict === 'commented' || touched) return { icon: Eye, label: tr('Em revisão'), cls: '' };
  return { icon: CircleDashed, label: tr('Não acessada'), cls: 'muted' };
}

export const nf = new Intl.NumberFormat(locale());
export const usd = (n: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', maximumFractionDigits: n < 0.1 ? 3 : 2 }).format(n);
export const tokens = (u: Usage) => tr('{v0} tokens de entrada{v1}, {v2} de saída', { v0: nf.format(u.input), v1: u.cached ? tr(' ({v0} relidos do cache, que pesam menos)', { v0: nf.format(u.cached) }) : '', v2: nf.format(u.output) });
export const plural = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;
const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
export function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return rtf.format(Math.trunc(s / size), unit);
  }
  return tr('agora');
}

export const LABELS = {
  type: { feature: tr('Funcionalidade'), bugfix: tr('Correção'), refactor: tr('Refatoração'), performance: tr('Desempenho'), security: tr('Segurança'), test: tr('Testes'), docs: tr('Documentação'), chore: tr('Manutenção') } as Record<string, string>,
  level: { low: tr('Baixo'), medium: tr('Médio'), high: tr('Alto'), critical: tr('Crítico') },
  severity: { low: tr('Baixa'), medium: tr('Média'), high: tr('Alta'), critical: tr('Crítica') },
  attention: { low: tr('Atenção baixa'), medium: tr('Atenção média'), high: tr('Atenção alta') } as Record<string, string>,
  verdict: { approve: tr('Aprovar'), comment: tr('Comentar'), request_changes: tr('Pedir mudanças') } as Record<string, string>,
};
export const STATUS: Record<PrStatus, [LucideIcon, string]> = {
  open: [GitPullRequest, tr('Aberta')], draft: [GitPullRequestDraft, tr('Rascunho')], merged: [GitMerge, tr('Mesclada')], closed: [GitPullRequestClosed, tr('Fechada')], branch: [GitBranch, tr('Branch sem PR')], local: [Laptop, tr('Local')],
};

export const target = ({ repo, number, branch, local }: Target): Target => ({ repo, number, branch, local });
export const same = (a: Target, b?: Target | null) => !!b && a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number && a.branch === b.branch && a.local === b.local;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// O que o Claude está consultando. O caminho chega com a pasta temporária da cópia; só o trecho dentro do repositório interessa.
const VERB: Record<string, string> = { Read: tr('lendo'), Grep: tr('procurando'), Glob: tr('listando') };
export const stepText = ({ tool, on }: { tool: string; on: string }) => `${VERB[tool] ?? tool} ${String(on).replace(/^.*\/pr-\w+\/code\//, '').slice(0, 80)}`;
