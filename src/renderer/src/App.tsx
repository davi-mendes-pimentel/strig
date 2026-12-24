import { CircleAlert, CircleCheck, LoaderCircle, PanelLeft, X } from 'lucide-react';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { nf, stepText } from '@/lib/format';
import { qc } from '@/lib/queries';
import { analyze, checkHead, closePanel, newTodo, openChat, openDialog, openReview, openSearch, setSidebar, showTab, step, TABS, toggleViewed, useApp } from '@/lib/store';
import { closeToast, useToasts } from '@/lib/toast';
import { Dialogs } from '@/components/Dialogs';
import { AskClone, Home } from '@/components/Home';
import { Panel } from '@/components/panel/Panel';
import { PrView } from '@/components/PrView';
import { toggleTheme } from '@/components/Settings';
import { Sidebar } from '@/components/Sidebar';
import { SymbolCard } from '@/components/SymbolCard';
import { Loading } from '@/components/text';
import { Button, IconButton } from '@/components/ui/button';
import { GroupView } from '@/components/Group';
import { tr } from '../../shared/i18n.ts';

const toggleSidebar = () => setSidebar(!useApp.getState().navOpen);

// ---------- Atalhos ----------
const SHORTCUTS: Record<string, () => unknown> = {
  ...Object.fromEntries(TABS.filter((t) => t !== 'layout' && t !== 'scenarios').map((t, i) => [i + 1, () => showTab(t)])),
  0: () => showTab('layout'), // chegaram depois; os outros números continuam os mesmos
  e: () => showTab('scenarios'),
  j: () => step(1), k: () => step(-1), v: toggleViewed, r: openReview, a: () => analyze(), c: () => openChat(),
};
function onKey(e: KeyboardEvent) {
  const { dialog, view, tab } = useApp.getState();
  if ((e.ctrlKey || e.metaKey) && e.key === 'f' && view === 'pr' && !dialog) {
    e.preventDefault();
    return openSearch();
  }
  // o cartão do símbolo e as janelas tratam o próprio Esc, e nesse caso o evento já chega marcado
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || dialog || (e.target as Element).closest('input, textarea, select')) return;
  if (e.key === 'Escape') return closePanel();
  if (e.key === '/') {
    e.preventDefault();
    setSidebar(true);
    return requestAnimationFrame(() => document.getElementById('nav-filter')?.focus());
  }
  if (e.key === 'b') return toggleSidebar();
  if (e.key === '?') return openDialog({ kind: 'help' });
  if (e.key === 't') return toggleTheme();
  if (e.key === 'n') {
    e.preventDefault();
    return newTodo();
  }
  if (view !== 'pr') return;
  const action = SHORTCUTS[e.key];
  if (!action) return;
  e.preventDefault(); // a letra não pode cair no campo que o atalho acabou de abrir
  if ('jkv'.includes(e.key) && tab !== 'files' && tab !== 'tests') showTab('files');
  action();
}
// Links dentro dos comentários abrem no navegador.
function onLink(e: MouseEvent) {
  const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]');
  if (!a || a.target) return;
  e.preventDefault();
  if (a.href.startsWith('https://')) window.open(a.href);
}
// Quem volta do editor quer ver o que acabou de mudar na pasta.
function onFocus() {
  qc.invalidateQueries({ queryKey: ['local'] });
  if (useApp.getState().pr?.local) checkHead();
}

function Task() {
  const running = useApp((s) => s.running), progress = useApp((s) => s.progress);
  if (!running) return null;
  return <div id="task" role="status"><LoaderCircle className="icon spin" /><span id="task-text">{!progress ? tr('O Claude está lendo {running}…', { running }) : tr('Analisando {running}: {v1}', { running, v1: progress.step ? stepText(progress.step) : `${nf.format(progress.chars)} caracteres escritos` })}</span><Button id="cancel" onClick={() => api.cancel()}>{tr('Cancelar')}</Button></div>;
}
function Toasts() {
  return <div id="toasts" role="status" aria-live="polite">{useToasts().map((t) => <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}>{t.error ? <CircleAlert className="icon" /> : <CircleCheck className="icon" />}<span>{t.message}</span><IconButton label={tr('Fechar aviso')} onClick={() => closeToast(t.id)}><X className="icon" /></IconButton></div>)}</div>;
}

export function App() {
  const view = useApp((s) => s.view), navOpen = useApp((s) => s.navOpen);
  useEffect(() => {
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onLink);
    window.addEventListener('focus', onFocus);
    const timer = setInterval(checkHead, 120_000);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onLink);
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, []);
  return <>
    <div id="app" className={navOpen ? '' : 'nav-closed'}>
      <Sidebar />
      <div id="nav-backdrop" onClick={() => setSidebar(false)} />
      <IconButton id="nav-toggle" label={tr('Mostrar ou ocultar o menu')} title={tr('Mostrar ou ocultar o menu (b)')} aria-controls="sidebar" aria-expanded={navOpen} onClick={toggleSidebar}><PanelLeft className="icon" /></IconButton>
      <main id="content">
        {view === 'home' && <Home />}
        {view === 'loading' && <div id="loading" className="page"><Loading text={tr('Preparando o diff…')} /></div>}
        {view === 'clone' && <AskClone />}
        {view === 'pr' && <PrView />}
        {view === 'group' && <GroupView />}
      </main>
      {view === 'pr' && <Panel />}
    </div>
    {view === 'pr' && <SymbolCard />}
    <Task />
    <Dialogs />
    <Toasts />
  </>;
}
