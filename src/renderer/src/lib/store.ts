// O que está aberto na tela e as ações sobre isso. Dados do motor ficam em queries.ts.
import { flushSync } from 'react-dom';
import { useMemo } from 'react';
import { create } from 'zustand';
import { linesAt, parsePatch, isFront } from '../../../shared/patch.ts';
import type { Check, Draft, Finding, Group, Inspection, Loc, Pr, PrState, ProgressStep, Quote, Review, SavedReview, Side, Target, Todo } from '../../../shared/types.ts';
import { api } from './api';
import { belongs, buildDiff, type Diff, type DiffFile, type DiffView, groupsOf, isViewed, type Order, orderedFiles, orderOf, ownLines, partWith, type Picked, type Range, seenCount, seenLines, whereIs, withSeen, withViewed } from './diff';
import { errorText, same, target } from './format';
import { connectedTo, exploreNow, hostName, markAnalyzed, modelNow, prKey, qc, refreshKnowledge, repoName, settingsNow } from './queries';
import { report, toast } from './toast';
import { tr } from '../../../shared/i18n.ts';

export const TABS = ['analysis', 'files', 'tests', 'impact', 'security', 'infra', 'layout', 'screens', 'scenarios', 'talk', 'conflicts'] as const; // Responsividade, Telas e Conflitos só aparecem quando há o que mostrar
export type Tab = (typeof TABS)[number];
export interface Composer { side: Side; start: number; line: number; editing?: Draft }
interface FileUi { open?: boolean; rendered?: boolean; shown?: Record<number, number>; peek?: number[]; seenOpen?: Record<string, boolean> }
export type Dialog = { kind: 'review' | 'domains' | 'lessons' | 'merge' | 'help' | 'settings' | 'related' } | { kind: 'dismiss'; finding: Finding } | { kind: 'fix'; findings: Finding[] } | { kind: 'todo'; todo: Partial<Todo> };
// Uma tela do painel lateral. `top` é a rolagem dela quando a pessoa foi para outra.
export type Panel = { id: number; top?: number } & PanelView;
type PanelView =
  | { kind: 'file'; loc: Pick<Loc, 'path' | 'external' | 'line'> & { label?: string; changed?: boolean } }
  | { kind: 'references'; loc: Loc }
  | { kind: 'explanation'; loc: Loc }
  | { kind: 'history'; loc: Loc }
  | { kind: 'topic'; loc: Loc; text?: string }
  | { kind: 'research'; topic: string }
  | { kind: 'definitions'; loc: Loc; found: Inspection }
  | { kind: 'chat'; quote?: Quote | null }
  | { kind: 'checks' }
  | { kind: 'log'; check: Check }
  | { kind: 'failure'; check: Check };
export interface SymbolCard { loc: Loc; x: number; y: number; code: string; selection?: boolean; picked?: Picked; found?: Inspection; error?: string }

const EMPTY_WORK: PrState = { drafts: [], viewed: {}, dismissed: [], body: '' };
const pref = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;

interface State {
  view: 'home' | 'loading' | 'clone' | 'pr' | 'group';
  group: Group | null; // a análise em grupo aberta
  picked: Target[]; // PRs escolhidas no Início para a análise em grupo
  clone: { repo: string; item: string | Target } | null;
  serial: number; // muda a cada abertura
  navOpen: boolean;
  dialog: Dialog | null;
  // PR aberta
  pr: Pr | null;
  saved: SavedReview | null;
  work: PrState; // rascunhos e marcações, que vão para o disco
  tab: Tab;
  visited: Tab[];
  newCommits: boolean;
  question: string; // pergunta da conversa, ainda não enviada
  replies: Record<string, string>; // respostas em digitação, por conversa
  // Claude
  model: string;
  full: boolean;
  explore: boolean;
  running: string | null;
  progress: { chars: number; step?: ProgressStep } | null;
  panelStep: ProgressStep | null;
  // diff
  order: Order;
  diffView: DiffView;
  blank: boolean;
  tree: boolean;
  single: boolean; // um arquivo por vez
  search: string; // arquivos, símbolos e texto da PR
  range: Range | null;
  rangeBusy: boolean;
  ui: Record<string, FileUi>;
  sources: Record<string, string[]>;
  composers: Record<string, Composer>; // um por arquivo; o texto fica à parte para a digitação não redesenhar o diff
  texts: Record<string, string>;
  current: string | null;
  base: string | null; // onde o frontend da PR está rodando, quando a pessoa informou
  // inspeção
  panel: Panel[];
  symbol: SymbolCard | null;
}

const narrow = matchMedia('(max-width: 1100px)');
const NO_PR = {
  pr: null, saved: null, work: EMPTY_WORK, visited: [], newCommits: false, question: '', replies: {}, range: null, rangeBusy: false, ui: {}, sources: {}, composers: {}, texts: {}, current: null, base: null, symbol: null, search: '',
} satisfies Partial<State>;

export const useApp = create<State>(() => ({
  view: 'home', group: null, picked: [], clone: null, serial: 0, navOpen: pref('nav', 'open') !== 'closed', dialog: null, ...NO_PR, tab: 'files',
  model: '', full: true, explore: pref('explore', 'on') !== 'off', running: null, progress: null, panelStep: null,
  order: pref('diff:order', 'folder') as Order, diffView: pref('diff:view', 'unified') as DiffView, blank: pref('diff:blank', 'show') === 'hide', tree: pref('diff:tree', 'shown') !== 'hidden', single: pref('diff:single', 'all') === 'one',
  panel: [],
}));
const get = useApp.getState, set = useApp.setState;

export const openDialog = (dialog: Dialog | null) => set({ dialog });
export const review = () => get().saved?.review ?? null;
export const useReview = (): Review | null => useApp((s) => s.saved?.review ?? null);
// Os apontamentos da análise da PR e os das análises em grupo de que ela fez parte (se a PR não mudou desde então).
const NO_FINDINGS: Finding[] = [];
export function useFindings(): Finding[] {
  const own = useReview()?.findings, groups = useApp((s) => s.pr?.groups);
  return useMemo(() => {
    const extra = (groups ?? []).filter((g) => !g.stale).flatMap((g) => g.findings);
    return extra.length ? [...(own ?? []), ...extra] : (own ?? NO_FINDINGS);
  }, [own, groups]);
}
const content = () => document.getElementById('content')!;

// ---------- Menu lateral ----------
export function setSidebar(navOpen: boolean) {
  set({ navOpen });
  if (!narrow.matches) localStorage.setItem('nav', navOpen ? 'open' : 'closed');
}
const defaultNav = () => (narrow.matches ? !get().pr : pref('nav', 'open') !== 'closed');
narrow.onchange = () => set({ navOpen: defaultNav() });

// ---------- Rascunhos e marcações ----------
const works = new WeakMap<Pr, PrState>(); // o que a PR tinha ao ser fechada, para respostas que chegam depois
export function updateWork(fn: (w: PrState) => PrState, pr = get().pr!) {
  const now = get();
  const open = now.pr && same(now.pr, pr) ? now.pr : null;
  const work = fn(open ? now.work : (works.get(pr) ?? EMPTY_WORK));
  works.set(open ?? pr, work);
  if (open) set({ work });
  return api.saveState(target(pr), work).catch((e) => toast(tr('O rascunho não foi salvo: {errorText}', { errorText: errorText(e) }), true));
}

// ---------- Abrir PR ou branch ----------
const unsaved = (path: string) => {
  const { composers, texts } = get();
  return !!texts[path]?.trim() && texts[path] !== composers[path]?.editing?.body;
};
export const hasUnsaved = () => Object.keys(get().composers).some(unsaved);
const leave = () => !get().pr || !hasUnsaved() || confirm(tr('Há um comentário que você não terminou de escrever. Sair mesmo assim?'));
let scrolls: Partial<Record<Tab, number>> = {};

function show(view: State['view'], more: Partial<State> = {}) {
  if (view !== 'pr') closePanel();
  set({ view, ...more });
  if (view !== 'loading') set({ navOpen: defaultNav() });
  content().scrollTop = 0;
}
export async function openItem(item: string | Target, keepTab = false) {
  if (!leave()) return;
  const serial = get().serial + 1;
  const tab = get().pr && keepTab ? get().tab : null;
  show('loading', { ...NO_PR, serial });
  qc.removeQueries({ queryKey: ['pr'] });
  try {
    const pr = await api.load(typeof item === 'string' ? item : target(item));
    if (serial !== get().serial) return;
    if (pr.id === undefined) return show('clone', { clone: { repo: pr.needsClone, item } });
    const work = { ...EMPTY_WORK, ...pr.state };
    works.set(pr, work);
    scrolls = {};
    const first = tab && tab !== 'conflicts' && (!['screens', 'layout'].includes(tab) || hasScreens(pr, pr.saved?.review)) ? tab : pr.saved ? 'analysis' : 'files';
    show('pr', { pr, work, saved: pr.saved, tab: first, visited: [first] });
  } catch (e) {
    if (serial !== get().serial) return;
    show('home');
    report(e);
  }
}
export const reload = () => openItem(target(get().pr!), true);

// ---------- Análise em grupo ----------
export function openGroup(group: Group) {
  if (leave()) show('group', { ...NO_PR, group, serial: get().serial + 1 });
}
export const togglePick = (item: Target) => set((s) => ({ picked: s.picked.some((p) => same(p, item)) ? s.picked.filter((p) => !same(p, item)) : [...s.picked, item] }));
export async function analyzeGroup(items: Target[]) {
  if (get().running) return toast(tr('Já há uma análise em andamento.'), true);
  set({ running: 'group', progress: null });
  try {
    const group = await api.groupAnalyze(items.map(target), modelNow(), exploreNow());
    qc.invalidateQueries({ queryKey: ['groups'] });
    set({ picked: [] });
    if (get().view === 'home' || get().view === 'group') openGroup(group);
    else toast(tr('A análise em grupo terminou e está em Análises salvas.'));
  } catch (e) {
    toast(errorText(e), errorText(e) !== 'Análise cancelada.');
  } finally {
    set({ running: null });
  }
}
// Abre a PR de um item do grupo já na linha do apontamento.
export async function openFromGroup(item: Target, file?: string, line?: number | null) {
  await openItem(item);
  if (file && get().pr && same(get().pr!, item)) requestAnimationFrame(() => void goTo(file, line));
}
export function goHome() {
  if (leave()) show('home', { ...NO_PR, serial: get().serial + 1 });
}

// Avisa quando chegam commits com a PR aberta. Falhas de rede ficam em silêncio: é só um aviso.
export async function checkHead() {
  const { pr, newCommits } = get();
  if (!pr || pr.unavailable || document.hidden || newCommits || !(pr.local || connectedTo(settingsNow(), pr.repo))) return;
  const head = await api.head(pr.id).catch(() => pr.sha);
  if (pr === get().pr && head !== pr.sha) set({ newCommits: true });
}

// ---------- Abas ----------
// Telas e Responsividade só existem se a PR mexe em interface.
export const hasScreens = (pr: Pr, r?: Review | null) => !!r?.screens?.length || !!r?.findings.some((f) => f.kind === 'responsive' || f.kind === 'fluid') || pr.files.some((f) => isFront(f.path));
export function tabVisible(tab: Tab) {
  if (tab === 'screens' || tab === 'layout') return hasScreens(get().pr!, review());
  return tab !== 'conflicts' || !!qc.getQueryData<{ files: unknown[] }>(prKey('conflicts'))?.files.length;
}
export function showTab(tab: Tab) {
  const now = get();
  if (document.fullscreenElement) document.exitFullscreen(); // veio de um diagrama em tela cheia
  if (now.tab === tab || !now.pr || !tabVisible(tab)) return;
  scrolls[now.tab] = content().scrollTop;
  flushSync(() => set({ tab, visited: now.visited.includes(tab) ? now.visited : [...now.visited, tab] }));
  content().scrollTop = scrolls[tab] ?? 0;
  document.getElementById(`open-${tab}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // a barra rola quando as abas não cabem
  // o que falhou tenta de novo quando a pessoa troca de aba
  qc.refetchQueries({ queryKey: prKey(), predicate: (q) => q.state.status === 'error' });
}

// ---------- Diff ----------
let last: { args: unknown[]; diff: Diff } | undefined;
export function diffOf(s: State): Diff {
  const r = s.saved?.review ?? null;
  const goals = orderOf(s.order, r, s.range) === 'goal' ? r!.goals! : null;
  const args = [s.pr, s.range, goals, s.blank];
  if (!last || args.some((a, i) => a !== last!.args[i])) last = { args, diff: buildDiff(s.pr!, s.range, goals, s.blank) };
  return last.diff;
}
export const useDiff = () => useApp(diffOf);
const sectionFiles = (s: State) => diffOf(s).files.filter((f) => f.test === (s.tab === 'tests'));
const ordered = () => orderedFiles(groupsOf(sectionFiles(get()), orderOf(get().order, review(), get().range), review()));
export const patchUi = (key: string, patch: FileUi) => set((s) => ({ ui: { ...s.ui, [key]: { ...s.ui[key], ...patch } } }));

const CLEAN = { ui: {}, sources: {} }; // com outro recorte ou agrupamento, os blocos são outros
export function setOrder(order: Order) {
  localStorage.setItem('diff:order', order);
  set({ order, ...CLEAN });
}
export function setBlank(blank: boolean) {
  localStorage.setItem('diff:blank', blank ? 'hide' : 'show');
  set({ blank, ui: {} });
}
export function setDiffView(diffView: DiffView) {
  localStorage.setItem('diff:view', diffView);
  set({ diffView });
}
export function toggleSingle() {
  localStorage.setItem('diff:single', get().single ? 'all' : 'one');
  set({ single: !get().single });
}
export function toggleTree() {
  localStorage.setItem('diff:tree', get().tree ? 'hidden' : 'shown');
  set({ tree: !get().tree });
}

export const rangeValue = (range: Range | null) => (range?.commit ? `commit:${range.commit}` : (range?.since ?? ''));
// '' para a PR inteira, um commit a partir do qual comparar, ou "commit:" e o commit a mostrar.
export async function setRange(value: string) {
  const pr = get().pr!;
  if (rangeValue(get().range) === value) return true;
  if (hasUnsaved() && !confirm(tr('Descartar o comentário que você está escrevendo?'))) return false;
  set({ rangeBusy: true });
  try {
    const commit = /^commit:(.+)/.exec(value)?.[1];
    let range: Range | null = null;
    if (commit) {
      const c = await api.commit(pr.id, commit);
      range = { ...c, forward: c.forward.map((f) => ({ ...f, hunks: parsePatch(f.patch) })) };
    } else if (value) range = await api.changes(pr.id, value);
    if (pr !== get().pr) return false;
    set({ range, composers: {}, texts: {}, ...CLEAN });
    content().scrollTop = 0;
    return true;
  } catch (e) {
    report(e);
    return false;
  } finally {
    if (pr === get().pr) set({ rangeBusy: false });
  }
}

const STEP = 20; // linhas reveladas por clique
export async function reveal(file: DiffFile, i: number) {
  const { pr, range } = get();
  try {
    if (!get().sources[file.path]) {
      const text = await api.file(pr!.id, file.path, range?.commit);
      if (text == null) throw new Error(tr('O conteúdo deste arquivo não está disponível.'));
      if (pr !== get().pr || range !== get().range) return;
      set((s) => ({ sources: { ...s.sources, [file.path]: text.replace(/\n$/, '').split('\n') } }));
    }
    const shown = get().ui[file.key]?.shown ?? {};
    patchUi(file.key, { shown: { ...shown, [i]: (shown[i] ?? 0) + STEP } });
  } catch (e) {
    report(e);
  }
}

export function setViewed(file: DiffFile, on: boolean) {
  const diff = diffOf(get()), { done, total } = seenCount(file, seenLines(diff, file.path, get().work.seen)), lines = ownLines(file);
  // desmarcar um arquivo visto bloco a bloco é querer vê-lo de novo
  const again = !on && total > 0 && done === total;
  updateWork((w) => ({ ...w, viewed: withViewed(diff, file, on, w.viewed), ...(again && { seen: withSeen(diff, file.path, { old: lines.flatMap((l) => l.old ?? []), new: lines.flatMap((l) => l.new ?? []) }, false, w.seen) }) }));
  patchUi(file.key, { open: !on });
}
// Marca um bloco. Quando todas as linhas alteradas foram vistas, o arquivo também é marcado.
export function setSeen({ key, ...lines }: Picked, on: boolean) {
  const diff = diffOf(get()), file = diff.files.find((f) => f.key === key), { work } = get();
  set({ symbol: null });
  getSelection()?.removeAllRanges();
  if (!file) return;
  const seen = withSeen(diff, file.path, lines, on, work.seen);
  if (on && seen.length === (work.seen?.length ?? 0)) return toast(tr('Estas linhas já foram vistas ou não fazem parte do diff.'), true);
  const { done, total } = seenCount(file, seenLines(diff, file.path, seen)), all = on && total > 0 && done === total;
  updateWork((w) => ({ ...w, seen, ...((all || (!on && isViewed(file, w.viewed))) && { viewed: withViewed(diff, file, all, w.viewed) }) }));
  patchUi(key, { open: !all });
}

export const toggleSeen = (key: string, at: string, open: boolean) => patchUi(key, { seenOpen: { ...get().ui[key]?.seenOpen, [at]: open } });

const nodeOf = (key: string) => document.querySelector<HTMLElement>(`#diffs > [data-key="${CSS.escape(key)}"]`);
export function currentKey() {
  const bar = document.getElementById('files-bar');
  if (!bar) return null;
  if (get().single) return document.querySelector<HTMLElement>('#diffs > [data-key]')?.dataset.key ?? null; // só ele está na tela
  const top = bar.getBoundingClientRect().bottom + 12;
  return [...document.querySelectorAll<HTMLElement>('#diffs > [data-key]')].findLast((n) => n.getBoundingClientRect().top <= top)?.dataset.key ?? ordered()[0]?.key ?? null;
}
function scrollTwice(node: Element, block: ScrollLogicalPosition) {
  node.scrollIntoView({ block });
  // os vizinhos são desenhados ao chegar e mudam de altura; ajusta uma vez depois disso
  requestAnimationFrame(() => requestAnimationFrame(() => node.scrollIntoView({ block })));
}
export function goToFile(file: DiffFile, line?: number | null, side: Side = 'RIGHT') {
  showTab(file.test ? 'tests' : 'files');
  flushSync(() => {
    if (get().single) set({ current: file.key });
    patchUi(file.key, { open: true, rendered: true });
  });
  const node = nodeOf(file.key);
  const find = () => (line ? node?.querySelector(`tr[data-${side === 'LEFT' ? 'left' : 'right'}="${line}"]`) : null);
  // a linha pode estar num bloco visto, que fica recolhido
  const bar = !find() && line ? node?.querySelector<HTMLElement>(`tr[data-lines~="${side === 'LEFT' ? 'L' : 'R'}${line}"]`) : null;
  if (bar) flushSync(() => toggleSeen(file.key, bar.dataset.at!, true));
  const row = find();
  if (row) {
    scrollTwice(row, 'center');
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1600);
  } else if (node) scrollTwice(node, 'start');
  return row;
}
// Abre a busca com o que estiver selecionado, como num editor.
export function openSearch() {
  const picked = getSelection()?.toString().trim() ?? '';
  if (!get().tree) flushSync(toggleTree);
  if (get().tab !== 'tests') showTab('files');
  if (picked && !picked.includes('\n') && picked.length <= 100) flushSync(() => set({ search: picked }));
  const input = document.querySelector<HTMLInputElement>('#tree-filter');
  input?.focus();
  input?.select();
}
export async function goTo(path: string, line?: number | null) {
  // um arquivo fora do recorte atual só existe na PR inteira
  if (!partWith(diffOf(get()), path) && get().range && !(await setRange(''))) return;
  const file = partWith(diffOf(get()), path, line);
  if (file) goToFile(file, line);
}
export async function showGoal(index: number) {
  if (get().range?.commit && !(await setRange(''))) return;
  setOrder('goal');
  const files = diffOf(get()).files.filter((f) => f.goal === index);
  if (!files.length) return toast(tr('Nenhum bloco do diff foi ligado a este problema.'));
  // começa pelo código; os testes do mesmo problema ficam na aba deles
  showTab(files.some((f) => !f.test) ? 'files' : 'tests');
  document.querySelector(`#diffs > [data-goal="${index}"]`)?.scrollIntoView({ block: 'start' });
}
export function step(delta: number) {
  const list = ordered();
  const next = list[list.findIndex((f) => f.key === currentKey()) + delta];
  if (next) goToFile(next);
}
export function toggleViewed() {
  const { symbol, range } = get();
  if (symbol?.picked && !range) return setSeen(symbol.picked, true); // com um trecho selecionado, é ele
  const file = ordered().find((f) => f.key === currentKey());
  if (file) markViewed(file, !isViewed(file, get().work.viewed), true);
}
// Marcar como visto leva ao próximo não visto, como no Bitbucket: pela tecla v sempre; pela caixa, no modo um por vez.
// Depois do último, volta aos que ficaram para trás.
export function markViewed(file: DiffFile, on: boolean, jump = get().single) {
  flushSync(() => setViewed(file, on));
  if (!on || !jump) return;
  const list = ordered(), i = list.findIndex((f) => f.key === file.key);
  const next = [...list.slice(i + 1), ...list.slice(0, i)].find((f) => !isViewed(f, get().work.viewed));
  if (next) goToFile(next);
  else toast(tr('Todos os arquivos foram vistos.'));
}

// ---------- Comentários de linha ----------
export const setText = (path: string, text: string) => set((s) => ({ texts: { ...s.texts, [path]: text } }));
export function openComposer(file: DiffFile, composer: Composer, text: string) {
  if (unsaved(file.path) && !confirm(tr('Descartar o comentário que você está escrevendo neste arquivo?'))) return;
  set((s) => ({ composers: { ...s.composers, [file.path]: composer }, texts: { ...s.texts, [file.path]: text } }));
  patchUi(file.key, { open: true });
}
export function closeComposer(path: string) {
  set((s) => {
    const { [path]: _c, ...composers } = s.composers, { [path]: _t, ...texts } = s.texts;
    return { composers, texts };
  });
}
export function saveDraft(path: string) {
  const { composers, texts } = get();
  const { editing, side, start, line } = composers[path];
  const text = linesAt(diffOf(get()).prHunks[path] ?? [], side, start, line)!.join('\n');
  updateWork((w) => ({ ...w, drafts: [...w.drafts.filter((d) => d !== editing), { path, side, start, line, body: texts[path], text }] }));
  closeComposer(path);
}
export const removeDraft = (draft: Draft) => updateWork((w) => ({ ...w, drafts: w.drafts.filter((d) => d !== draft) }));
// Só PR aberta no servidor, ou código desta máquina, aceita comentário.
export function startComment(file: DiffFile, side: Side, a: number, b: number) {
  const { pr } = get();
  if (!pr!.number && !pr!.local) return toast(tr('Esta branch ainda não tem PR. Abra a PR no {hostName} para comentar.', { hostName: hostName(pr!.repo) }), true);
  const [start, end] = [Math.min(a, b), Math.max(a, b)];
  // linhas seguidas aqui podem estar em blocos separados no diff da PR, e o servidor recusa a seleção
  openComposer(file, { side, start: linesAt(diffOf(get()).prHunks[file.path] ?? [], side, start, end) ? start : end, line: end }, '');
}
export const composerIn = (diff: Diff, file: DiffFile, c?: Composer) => (c && belongs(diff, file, c.line, c.side) ? c : undefined);

// ---------- Revisão ----------
export function reviewHidden(pr: Pr, work: PrState) {
  return pr.local ? !work.drafts.length && !work.body : !pr.number || !!pr.unavailable;
}
// Código local não tem para onde enviar: as anotações saem como texto, para colar onde for útil.
async function copyNotes() {
  const { drafts, body } = get().work;
  await navigator.clipboard.writeText([body.trim(), ...drafts.map((d) => `${d.path}:${d.start && d.start < d.line ? `${d.start}-` : ''}${d.line}${d.side === 'LEFT' ? tr(' (versão anterior)') : ''}\n${d.body}`)].filter(Boolean).join('\n\n'));
  toast(tr('Anotações copiadas, com arquivo e linha.'));
}
export function openReview() {
  const { pr, work } = get();
  if (reviewHidden(pr!, work)) return;
  if (pr!.local) copyNotes().catch(report);
  else openDialog({ kind: 'review' });
}

// ---------- Análise ----------
export async function analyze(onlyNew = !!get().saved?.stale) {
  const { pr, running, full } = get();
  if (running || !pr || pr.unavailable) return;
  set({ running: pr.id, progress: null });
  try {
    const result = await api.analyze(modelNow(), full, onlyNew, exploreNow());
    toast(result.warning, true);
    const now = get();
    const open = now.pr?.id === result.id;
    const stale = result.sha !== (open ? now.pr!.sha : pr.sha);
    markAnalyzed(pr, result.date, stale);
    qc.invalidateQueries({ queryKey: ['saved'] });
    refreshKnowledge();
    if (!open) return toast(tr('A análise de {id} terminou e está em Análises salvas.', { id: result.id }));
    // com os arquivos agrupados por problema, a análise nova refaz as partes
    set({ saved: { ...result, stale }, ...(now.order === 'goal' && CLEAN) });
    if (now.tab !== 'analysis') toast(tr('Análise concluída. Os problemas já aparecem no diff.'));
  } catch (e) {
    toast(errorText(e), errorText(e) !== 'Análise cancelada.'); // a análise anterior, se havia, continua na tela
  } finally {
    set({ running: null });
  }
}
export function setExplore(explore: boolean) {
  localStorage.setItem('explore', explore ? 'on' : 'off');
  set({ explore });
}
export function dismiss(finding: Finding, key: string, reason: string) {
  const pr = get().pr!;
  updateWork((w) => ({ ...w, dismissed: [...w.dismissed, key] }));
  if (!reason) return;
  api.addLesson(pr.repo, tr('"{title}" não é problema: {reason}', { title: finding.title, reason })).then(() => {
    toast(tr('Problema dispensado. O Claude vai considerar o motivo nas próximas análises deste repositório.'));
    refreshKnowledge();
  }, report);
}

// ---------- Painel lateral ----------
let lastPanel = 0;
// O que estava sendo perguntado ao Claude ou buscado para a tela que sai.
function dropPending() {
  api.cancelExplain();
  qc.cancelQueries({ queryKey: ['panel'] });
}
const panelTop = () => document.getElementById('code-body')?.scrollTop;
export function push(view: PanelView) {
  if (document.fullscreenElement) document.exitFullscreen();
  dropPending();
  const top = panelTop();
  set((s) => ({ symbol: null, panelStep: null, panel: [...s.panel.map((p, i) => (i === s.panel.length - 1 ? { ...p, top } : p)), { id: ++lastPanel, ...view }].slice(-50) }));
}
export function panelBack() {
  dropPending();
  set((s) => ({ panelStep: null, panel: s.panel.slice(0, -1) }));
}
export function closePanel() {
  if (!get().panel.length) return void set({ symbol: null });
  dropPending();
  qc.removeQueries({ queryKey: ['panel'] });
  set({ panel: [], symbol: null });
}
export const patchPanel = (id: number, patch: { text?: string; quote?: Quote | null }) => set((s) => ({ panel: s.panel.map((p) => (p.id === id ? ({ ...p, ...patch } as Panel) : p)) }));
export const openChat = (quote?: Quote) => !get().pr?.unavailable && push({ kind: 'chat', quote });

// ---------- TODOs ----------
export const prOf = (pr: Pr) => ({ target: target(pr), title: pr.number ? `${pr.title} #${pr.number}` : pr.title });
export const newTodo = (code?: Todo['code'], note?: boolean) => {
  const { pr } = get();
  set({ symbol: null });
  openDialog({ kind: 'todo', todo: { ...(pr && prOf(pr)), code, ...(note && { note }) } });
};
// Abre a PR do TODO, se for outra, e vai ao código dele.
export async function goToTodo({ id, target: item, code }: Todo) {
  if (item && !same(item, get().pr)) await openItem(item);
  const { pr } = get();
  if (!code || !pr || !same(item!, pr)) return;
  if (pr.unavailable) return toast(tr('O código desta PR não está disponível agora.'), true);
  const line = whereIs(diffOf(get()).prHunks[code.path] ?? [], code);
  if (!pr.files.some((f) => f.path === code.path)) return push({ kind: 'file', loc: { path: code.path, line: code.start } });
  await goTo(code.path, code.side === 'RIGHT' ? line : null);
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`todo-${id}`)?.scrollIntoView({ block: 'center' })));
}

// ---------- Cartão do símbolo ----------
export function goToDefinition(found: Inspection, loc: Loc) {
  if (found.definitions.length === 1) push({ kind: 'file', loc: found.definitions[0] });
  else push({ kind: 'definitions', found, loc });
}
export async function inspect(loc: Loc, x: number, y: number, jump: boolean, code: string) {
  const card: SymbolCard = { loc, x, y, code };
  set({ symbol: card });
  try {
    const found = await api.inspect(get().pr!.id, loc);
    if (get().symbol !== card) return; // fechou ou clicou em outro
    if (jump && found.definitions.length && !found.here) return goToDefinition(found, loc);
    set({ symbol: { ...card, found } });
  } catch (e) {
    if (get().symbol === card) set({ symbol: { ...card, error: errorText(e) } });
  }
}

// ---------- Avisos do motor ----------
export function listen() {
  api.on('progress', (chars, progress) => set({ progress: { chars, step: progress } }));
  api.on('panelProgress', (panelStep) => set({ panelStep }));
  api.on('compacted', (repo, before, after) => {
    toast(tr('{before} aprendizados antigos de {repoName} foram resumidos em {after}. Confira em "Editar aprendizados".', { before, repoName: repoName(repo), after }));
    qc.invalidateQueries({ queryKey: ['lessons'] });
  });
}
// Credenciais novas mudam o que dá para ver e fazer na PR aberta.
export function reloadPrData() {
  qc.invalidateQueries({ queryKey: ['estimate'] });
  qc.invalidateQueries({ queryKey: prKey('discussion') });
}
