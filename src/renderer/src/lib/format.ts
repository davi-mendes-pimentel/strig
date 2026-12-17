import { CircleCheck, CircleDashed, CircleX, Eye, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Laptop, type LucideIcon } from 'lucide-react';
import type { PrItem, PrStatus, Target, Usage } from '../../../shared/types.ts';

// Onde você está na revisão da PR: o que enviou ao servidor vale mais que o que fez só aqui.
export function progressOf({ verdict, verdictSha, sha, touched }: PrItem): { icon: LucideIcon; label: string; cls: string } {
  const newer = !!verdictSha && !!sha && verdictSha !== sha;
  if (verdict === 'approved') return { icon: CircleCheck, label: newer ? 'Aprovada antes dos commits novos' : 'Aprovada', cls: newer ? 'warn' : 'ok' };
  if (verdict === 'changes') return { icon: CircleX, label: newer ? 'Mudanças pedidas, com commits novos' : 'Mudanças pedidas', cls: newer ? 'warn' : 'bad' };
  if (verdict === 'commented' || touched) return { icon: Eye, label: 'Em revisão', cls: '' };
  return { icon: CircleDashed, label: 'Não acessada', cls: 'muted' };
}

export const nf = new Intl.NumberFormat('pt-BR');
export const usd = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', maximumFractionDigits: n < 0.1 ? 3 : 2 }).format(n);
export const tokens = (u: Usage) => `${nf.format(u.input)} tokens de entrada${u.cached ? ` (${nf.format(u.cached)} relidos do cache, que pesam menos)` : ''}, ${nf.format(u.output)} de saída`;
export const plural = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;
const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
export function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return rtf.format(Math.trunc(s / size), unit);
  }
  return 'agora';
}

export const LABELS = {
  type: { feature: 'Funcionalidade', bugfix: 'Correção', refactor: 'Refatoração', performance: 'Desempenho', security: 'Segurança', test: 'Testes', docs: 'Documentação', chore: 'Manutenção' } as Record<string, string>,
  level: { low: 'Baixo', medium: 'Médio', high: 'Alto', critical: 'Crítico' },
  severity: { low: 'Baixa', medium: 'Média', high: 'Alta', critical: 'Crítica' },
  attention: { low: 'Atenção baixa', medium: 'Atenção média', high: 'Atenção alta' } as Record<string, string>,
  verdict: { approve: 'Aprovar', comment: 'Comentar', request_changes: 'Pedir mudanças' } as Record<string, string>,
};
export const STATUS: Record<PrStatus, [LucideIcon, string]> = {
  open: [GitPullRequest, 'Aberta'], draft: [GitPullRequestDraft, 'Rascunho'], merged: [GitMerge, 'Mesclada'], closed: [GitPullRequestClosed, 'Fechada'], branch: [GitBranch, 'Branch sem PR'], local: [Laptop, 'Local'],
};

export const target = ({ repo, number, branch, local }: Target): Target => ({ repo, number, branch, local });
export const same = (a: Target, b?: Target | null) => !!b && a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number && a.branch === b.branch && a.local === b.local;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// O que o Claude está consultando. O caminho chega com a pasta temporária da cópia; só o trecho dentro do repositório interessa.
const VERB: Record<string, string> = { Read: 'lendo', Grep: 'procurando', Glob: 'listando' };
export const stepText = ({ tool, on }: { tool: string; on: string }) => `${VERB[tool] ?? tool} ${String(on).replace(/^.*\/pr-\w+\/code\//, '').slice(0, 80)}`;
