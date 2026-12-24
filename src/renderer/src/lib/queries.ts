// Dados que vêm do motor. O TanStack Query guarda, junta pedidos iguais e descarta o que é de outra PR.
import { QueryCache, QueryClient, useQuery } from '@tanstack/react-query';
import { PLACES, place } from '../../../shared/repo.ts';
import type { Home, Pr, PrItem, Settings, Todo } from '../../../shared/types.ts';
import { api } from './api';
import { same } from './format';
import { useApp } from './store';
import { report } from './toast';
import { tr } from '../../../shared/i18n.ts';

export const qc = new QueryClient({
  queryCache: new QueryCache({ onError: (e, query) => query.meta?.toast && report(e) }),
  // o motor é local e quem decide quando atualizar é a pessoa: nada de repetir ou buscar de novo por conta própria
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity, networkMode: 'always' } },
});

// ---------- Configurações ----------
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api.getSettings(), meta: { toast: true } }).data;
export const settingsNow = () => qc.getQueryData<Settings>(['settings']);
export const usePrefs = () => useQuery({ queryKey: ['prefs'], queryFn: () => api.getPrefs(), meta: { toast: true } }).data;

// Há credencial para o provedor deste repositório?
export const connectedTo = (settings: Settings | undefined, repo: string) => !!settings?.connected.includes(place(repo).id);
export const hostName = (repo: string) => place(repo).name;
// Nome para mostrar; diz o provedor só quando há mais de um em uso.
export const repoName = (repo: string, settings = settingsNow()) => `${settings?.connected.some((id) => id !== place(repo).id) ? `${place(repo).name} · ` : ''}${place(repo).path}`;
export const isPrUrl = (text: string) => Object.values(PLACES).some((p) => text.includes(`${p.host}/`));

// O modelo e as opções da aba Análise valem para tudo o que se pede ao Claude.
export const modelNow = () => useApp.getState().model || settingsNow()!.models[0].id;
// pela API direta não há ferramentas para ler o repositório
export const exploreNow = () => useApp.getState().explore && !settingsNow()?.useApi;

// ---------- Menu ----------
export function useHome() {
  const settings = useSettings();
  return useQuery({ queryKey: ['home'], queryFn: () => api.home(), enabled: !!settings?.connected.length, meta: { toast: true } });
}
export const useSaved = () => useQuery({ queryKey: ['saved'], queryFn: () => api.savedReviews(), meta: { toast: true } }).data;
export const useLocal = () => useQuery({ queryKey: ['local'], queryFn: () => api.localList() });
export const refreshLists = () => Promise.all(['home', 'saved', 'local', 'repoPrs', 'branches'].map((key) => qc.invalidateQueries({ queryKey: [key] })));

export const useTodos = () => useQuery({ queryKey: ['todos'], queryFn: () => api.getTodos() });
export async function changeTodos(fn: (list: Todo[]) => Todo[]) {
  const old = qc.getQueryData<Todo[]>(['todos']);
  if (!old) throw new Error(tr('A lista de TODOs não pôde ser lida, então nada foi gravado por cima dela.'));
  const next = fn(old);
  qc.setQueryData(['todos'], next);
  await api.setTodos(next).catch((e) => {
    qc.invalidateQueries({ queryKey: ['todos'] }); // volta ao que está no disco
    throw e;
  });
}

// Troca o selo "Commits novos" assim que a análise termina, sem buscar as listas de novo.
export function markAnalyzed(pr: Pr, reviewed: string, outdated: boolean) {
  const mark = (list: PrItem[]) => list.map((p) => (same({ repo: p.repo, number: p.number }, pr) ? { ...p, reviewed, outdated } : p));
  qc.setQueryData<Home>(['home'], (h) => h && { ...h, toReview: { ...h.toReview, items: mark(h.toReview.items) }, mine: { ...h.mine, items: mark(h.mine.items) } });
  qc.setQueriesData<PrItem[]>({ queryKey: ['repoPrs'] }, (list) => list && mark(list));
}

// ---------- Da PR aberta ----------
// A chave leva o número da abertura: recarregar a PR busca tudo de novo, e uma resposta atrasada não aparece na PR errada.
export const prKey = (...rest: unknown[]) => ['pr', useApp.getState().serial, ...rest];
const usePr = () => useApp((s) => s.pr)!;

export function useDiscussion() {
  const pr = usePr(), settings = useSettings();
  return useQuery({ queryKey: prKey('discussion'), queryFn: () => api.discussion(pr.id), enabled: !!pr.number && !pr.unavailable && connectedTo(settings, pr.repo) });
}
export const reloadDiscussion = () => qc.invalidateQueries({ queryKey: prKey('discussion') });

// Descobre em segundo plano se a PR conflita com o destino.
export function useConflicts() {
  const pr = usePr(), settings = useSettings();
  const enabled = !pr.unavailable && ['open', 'draft', 'branch', 'local'].includes(pr.status!) && (!!pr.local || connectedTo(settings, pr.repo));
  const { data, error } = useQuery({ queryKey: prKey('conflicts'), queryFn: () => api.conflicts(pr.id), enabled });
  return { plan: data?.files.length ? data : null, error };
}
export function useImpact(enabled = true) {
  const pr = usePr();
  return useQuery({ queryKey: prKey('impact'), queryFn: () => api.impact(pr.id), enabled: enabled && !pr.unavailable });
}
export const useDomains = () => {
  const { repo } = usePr();
  return useQuery({ queryKey: ['domains', repo], queryFn: () => api.getDomains(repo), meta: { toast: true } }).data;
};
export const useLessons = () => {
  const { repo } = usePr();
  return useQuery({ queryKey: ['lessons', repo], queryFn: () => api.getLessons(repo), meta: { toast: true } }).data;
};
// O Claude acrescenta domínios a cada análise, e aprendizados são resumidos por trás.
export const refreshKnowledge = () => Promise.all(['domains', 'lessons', 'estimate'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
