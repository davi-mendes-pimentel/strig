import { Archive, BookMarked, Boxes, CircleCheck, ChevronRight, FilePen, Folder, FolderPlus, GitBranch, GitCommitHorizontal, History, House, Inbox, Keyboard, Laptop, ListTodo, Lock, type LucideIcon, Moon, RefreshCw, Search, Settings, Sparkles, StickyNote, Sun, Trash2, TriangleAlert, UserRound } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useState } from 'react';
import { PLACES, place } from '../../../shared/repo.ts';
import type { LocalRepo, PrGroup, PrItem, RepoItem, SavedItem, Target } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, errorText, plural, progressOf, same, STATUS, target } from '@/lib/format';
import { isPrUrl, qc, refreshLists, repoName, useHome, useLocal, useSaved, useSettings, useTodos } from '@/lib/queries';
import { goHome, openDialog, openGroup, openItem, useApp } from '@/lib/store';
import { useGroups } from './Group';
import { report, toast } from '@/lib/toast';
import { useDark } from './Mermaid';
import { toggleTheme } from './Settings';
import { NoteList, TodoList, todoText } from './Todos';
import { Count } from './ui/badge';
import { Button, IconButton } from './ui/button';
import { Input } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const RISK: Record<string, string> = { low: 'baixo', medium: tr('médio'), high: 'alto', critical: tr('crítico') };
const Query = createContext(''); // o que está no campo de filtro, em minúsculas
const matches = (q: string, ...texts: (string | undefined)[]) => !q || texts.join(' ').toLowerCase().includes(q);
const Note = ({ children, error }: { children: ReactNode; error?: boolean }) => <p className={`nav-note ${error ? 'error' : ''}`}>{children}</p>;

interface Item { item: Target; icon: LucideIcon; iconClass?: string; title: string; sub?: string; badge?: ReactNode }
function NavItem({ item, icon: Icon, iconClass = '', title, sub, badge }: Item) {
  const current = useApp((s) => same(item, s.pr));
  return (
    <button className="nav-item" title={sub ? `${title}\n${sub}` : title} aria-current={current ? 'page' : undefined} onClick={() => openItem(item)}>
      <Icon className={`icon ${iconClass}`} /><span className="nav-text"><span className="nav-title">{title}</span>{sub && <span className="nav-sub">{sub}</span>}</span>{badge}
    </button>
  );
}
// Nas PRs dos outros, o ícone diz onde você está na revisão; nas suas, se é rascunho.
const prItem = (p: PrItem, showRepo: boolean, own = !!p.own): Item => ({
  item: target(p), icon: own ? STATUS[p.draft ? 'draft' : 'open'][0] : progressOf(p).icon, iconClass: own ? '' : progressOf(p).cls, title: p.title, sub: `${showRepo ? `${repoName(p.repo)} ` : ''}#${p.number} · ${p.author}${own ? '' : ` · ${progressOf(p).label}`}`,
  badge: p.reviewed && (p.outdated ? <span className="badge-icon warn" title={tr('Commits novos desde a análise ({ago})', { ago: ago(p.reviewed) })}><GitCommitHorizontal className="icon" /></span> : <span className="badge-icon" title={tr('Analisada {ago}', { ago: ago(p.reviewed) })}><Sparkles className="icon" /></span>),
});

// Uma seção do menu. Filtrando, abre se houver resultado e some se não houver.
function Section({ id, icon: Icon, title, count, hits, startsOpen = true, children }: { id: string; icon: LucideIcon; title: string; count?: number; hits: number; startsOpen?: boolean; children: ReactNode }) {
  const q = use(Query);
  const [open, setOpen] = useState(() => JSON.parse(localStorage.getItem(`nav:${id}`) ?? String(startsOpen)) as boolean);
  if (q && !hits) return null;
  return (
    <details className="nav-section" id={`${id}-section`} open={open || !!q} onToggle={(e) => {
      if (q || e.currentTarget.open === open) return;
      setOpen(e.currentTarget.open);
      localStorage.setItem(`nav:${id}`, String(e.currentTarget.open));
    }}>
      <summary><ChevronRight className="icon chevron" /><Icon className="icon" /><span>{title}</span>{count != null && <Count>{count}</Count>}</summary>
      {children}
    </details>
  );
}
// Itens de uma seção, já filtrados.
function Items({ list, none }: { list: Item[]; none: string }) {
  const q = use(Query);
  return list.length ? list.filter((i) => matches(q, i.title, i.sub)).map((i) => <NavItem key={JSON.stringify(i.item)} {...i} />) : !q && <Note>{none}</Note>;
}
const hitsIn = (q: string, list: Item[]) => list.filter((i) => matches(q, i.title, i.sub)).length;

function PrSection({ id, icon, title, group, none, own }: { id: string; icon: LucideIcon; title: string; group: PrGroup; none: string; own?: boolean }) {
  const q = use(Query);
  const list = group.items.map((p) => prItem(p, true, own));
  return (
    <Section id={id} icon={icon} title={title} count={group.total} hits={hitsIn(q, list)}>
      <Items list={list} none={none} />
      {!q && group.total > list.length && <Note>{tr('Mostrando')}{' '}{list.length}{' '}{tr('de')}{' '}{group.total}.</Note>}
    </Section>
  );
}

// Conteúdo buscado só na primeira abertura; se falhar, reabrir tenta de novo.
function Lazy<T>({ className, title, summary, queryKey, load, children }: { className: string; title?: string; summary: ReactNode; queryKey: unknown[]; load: () => Promise<T>; children: (data: T) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const { data, error, isFetching } = useQuery({ queryKey, queryFn: load, enabled: open });
  return (
    <details className={className} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      <summary title={title}>{summary}</summary>
      <div>{data !== undefined ? children(data) : error && !isFetching ? <Note error>{errorText(error)}</Note> : open && <Note>{tr('Carregando…')}</Note>}</div>
    </details>
  );
}
function Repo({ name, private: hidden }: RepoItem) {
  return (
    <Lazy className="nav-repo" title={place(name).path} queryKey={['repoPrs', name]} load={() => api.repoPrs(name)} summary={<><ChevronRight className="icon chevron" />{hidden ? <Lock className="icon" /> : <BookMarked className="icon" />}<span className="nav-title">{place(name).path}</span></>}>
      {(prs) => <>
        {prs.length ? prs.map((p) => <NavItem key={p.number} {...prItem(p, false)} />) : <Note>{tr('Nenhuma PR aberta.')}</Note>}
        <Lazy className="nav-sub-section" queryKey={['branches', name]} load={() => api.branches(name)} summary={<><ChevronRight className="icon chevron" /><GitBranch className="icon" /><span>{tr('Branches')}</span></>}>
          {({ items, total, main }) => !items.length ? <Note>{tr('Só existe a')}{' '}{main ?? tr('branch principal')}.</Note> : <>
            {items.map((branch) => <NavItem key={branch} item={{ repo: name, branch }} icon={GitBranch} title={branch} />)}
            {total > 100 && <Note>{tr('Mostrando as 100 mais recentes de')}{' '}{total}.</Note>}
          </>}
        </Lazy>
      </>}
    </Lazy>
  );
}
function Repos({ id, title, list }: { id: string; title: string; list: RepoItem[] }) {
  const q = use(Query);
  const found = list.filter((r) => matches(q, r.name));
  return <Section id={id} icon={BookMarked} title={title} count={list.length} hits={found.length}>{found.map((r) => <Repo key={r.name} {...r} />)}</Section>;
}

const savedItem = (r: SavedItem): Item => ({
  item: target(r), icon: r.local ? Laptop : r.branch ? GitBranch : Sparkles, title: r.title ?? r.branch ?? tr('PR #{number}', { number: r.number }), sub: `${repoName(r.repo)} ${r.branch || r.local ? '' : `#${r.number} `}· risco ${RISK[r.risk] ?? r.risk} · ${ago(r.date)}`,
});
async function removeSaved(item: Target) {
  if (!confirm(tr('Excluir esta análise salva? Para vê-la de novo, será preciso analisar outra vez.'))) return;
  await api.removeReview(item).catch(report);
  await qc.invalidateQueries({ queryKey: ['saved'] });
}
function Saved({ list }: { list: SavedItem[] }) {
  const q = use(Query), groups = (useGroups() ?? []).filter((g) => matches(q, ...g.items.map((i) => `${i.repo} ${i.title}`)));
  const items = list.map(savedItem);
  return (
    <Section id="saved" icon={History} title={tr('Análises salvas')} count={list.length + groups.length} hits={hitsIn(q, items) + groups.length} startsOpen={false}>
      {groups.map((g) => <button key={g.id} className="nav-item" title={g.items.map((i) => `${repoName(i.repo)}: ${i.title}`).join('\n')} onClick={() => openGroup(g)}><Boxes className="icon" /><span className="nav-text"><span className="nav-title">{tr('Grupo de {n} PRs', { n: g.items.length })}</span><span className="nav-sub">{[...new Set(g.items.map((i) => repoName(i.repo)))].join(', ')} · {ago(g.date)}</span></span></button>)}
      {items.length ? items.filter((i) => matches(q, i.title, i.sub)).map((i) => <div className="nav-row" key={JSON.stringify(i.item)}><NavItem {...i} /><IconButton label={tr('Excluir análise salva')} className="reveal" onClick={() => removeSaved(i.item)}><Trash2 className="icon" /></IconButton></div>)
        : !groups.length && <Note>{tr('As análises que você fizer aparecem aqui.')}</Note>}
    </Section>
  );
}

// ---------- Nesta máquina ----------
const localItems = (r: LocalRepo): Item[] => (r.error !== undefined ? [] : [
  ...(r.changed > 0 ? [{ item: { repo: r.repo, local: 'work' }, icon: r.unmerged ? TriangleAlert : FilePen, title: tr('Alterações não commitadas'), sub: [plural(r.changed, tr('arquivo'), tr('arquivos')), r.unmerged && tr('{unmerged} em conflito', { unmerged: r.unmerged }), r.current].filter(Boolean).join(' · ') }] : []),
  ...r.branches.map((b) => ({ item: { repo: r.repo, branch: b.branch, local: 'branch' }, icon: GitBranch, title: b.branch, sub: [plural(b.ahead, 'commit', 'commits'), b.unpushed ? tr('{unpushed} não {v1}', { unpushed: b.unpushed, v1: b.unpushed === 1 ? tr('enviado') : tr('enviados') }) : tr('já no servidor'), b.branch === r.current && tr('atual')].filter(Boolean).join(' · ') })),
  ...r.stashes.map((s) => ({ item: { repo: r.repo, local: `stash:${s.sha}` }, icon: Archive, title: s.title, sub: `stash · ${ago(s.date)}` })),
]);
function Local({ list, error }: { list: LocalRepo[]; error: Error | null }) {
  const q = use(Query);
  const [toggled, setToggled] = useState<Record<string, boolean>>({}); // os que a pessoa abriu continuam abertos quando a lista se atualiza
  const repos = list.map((r) => ({ r, items: localItems(r) })).filter(({ r, items }) => matches(q, r.repo, ...items.flatMap((i) => [i.title, i.sub])));
  return (
    <Section id="local" icon={Laptop} title={tr('Nesta máquina')} hits={repos.length}>
      {repos.map(({ r, items }) => (
        <details key={r.repo} className="nav-repo" open={toggled[r.repo] ?? list.length === 1} onToggle={(e) => {
          const { open } = e.currentTarget;
          if (open !== (toggled[r.repo] ?? list.length === 1)) setToggled((t) => ({ ...t, [r.repo]: open }));
        }}>
          <summary title={r.dir}><ChevronRight className="icon chevron" /><Folder className="icon" /><span className="nav-title">{repoName(r.repo)}</span>{r.error === undefined && <Count>{items.length}</Count>}</summary>
          <div>{r.error !== undefined ? <Note error>{r.error}</Note> : items.length ? items.map((i) => <NavItem key={JSON.stringify(i.item)} {...i} />) : <Note>{tr('Nada além do que já está no servidor.')}</Note>}</div>
        </details>
      ))}
      {error && <Note error>{errorText(error)}</Note>}
      {!list.length && !q && <Note>{tr('Alterações, commits e stashes dos seus clones aparecem aqui.')}</Note>}
      {!q && <Button variant="link" className="mx-3 mt-1 mb-2 text-[12px]" run={async () => {
        const repo = await api.addLocal();
        if (!repo) return toast(tr('Nenhuma pasta escolhida. Na janela de seleção, confirme clicando no botão de abrir, não com Enter.'), true);
        setToggled((t) => ({ ...t, [repo]: true }));
        await qc.invalidateQueries({ queryKey: ['local'] });
      }}><FolderPlus className="icon" />{tr('Adicionar repositório')}</Button>}
    </Section>
  );
}

function Todos() {
  const q = use(Query), { data = [] } = useTodos(), list = data.filter((t) => !t.note);
  return <Section id="todos" icon={ListTodo} title="TODOs" count={list.filter((t) => !t.done).length} hits={list.filter((t) => todoText(t).includes(q)).length}><TodoList q={q} /></Section>;
}
function Notes() {
  const q = use(Query), { data = [] } = useTodos(), list = data.filter((t) => t.note);
  return <Section id="notes" icon={StickyNote} title={tr('Notas')} count={list.length} hits={list.filter((t) => todoText(t).includes(q)).length}><NoteList q={q} /></Section>;
}

export function Sidebar() {
  const [filter, setFilter] = useState('');
  const settings = useSettings(), { data: home, isFetching } = useHome(), saved = useSaved(), local = useLocal();
  const dark = useDark();
  const connected = settings?.connected ?? [];
  const groups = connected.map((id) => ({ id, repos: home?.repos.filter((r) => place(r.name).id === id) ?? [] })).filter((g, _, all) => g.repos.length || all.length === 1);
  return (
    <nav id="sidebar" aria-label={tr('Pull requests e repositórios')}>
      <div className="side-head">
        <Button id="go-home" variant="ghost" className="border-0 text-[15px] font-bold" onClick={goHome}><House className="icon" />{tr('Strig')}</Button>
        <IconButton id="nav-reload" label={tr('Atualizar listas')} run={refreshLists}><RefreshCw className={`icon ${isFetching ? 'spin' : ''}`} /></IconButton>
      </div>
      <form id="nav-form" className="search" onSubmit={(e) => {
        e.preventDefault();
        if (!isPrUrl(filter)) return;
        setFilter('');
        openItem(filter.trim());
      }}>
        <Search className="icon" />
        <Input id="nav-filter" className="w-full pl-[31px]" type="search" spellCheck={false} aria-label={tr('Filtrar ou colar a URL de uma PR')} placeholder={tr('Filtrar ou colar URL da PR')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </form>
      <div id="nav">
        <Query value={filter.trim().toLowerCase()}>
          {home && connected.length > 0 && <>
            <PrSection id="review" icon={Inbox} title={tr('Aguardando sua revisão')} group={home.toReview} none={tr('Nenhuma PR aguarda sua revisão.')} />
            <PrSection id="done" icon={CircleCheck} title={tr('Revisadas por você')} group={home.done} none={tr('Nenhuma PR aberta que você já revisou.')} />
            <PrSection id="mine" icon={UserRound} title={tr('Abertas por você')} group={home.mine} none={tr('Você não tem PRs abertas.')} own />
          </>}
          <Todos />
          <Notes />
          {(local.data || local.error) && <Local list={local.data ?? []} error={local.data ? null : local.error} />}
          {saved && <Saved list={saved} />}
          {home && connected.length > 0 && <>
            {groups.map(({ id, repos }) => <Repos key={id} id={id === 'github' ? 'repos' : `repos-${id}`} title={connected.length > 1 ? tr('Repositórios no {name}', { name: PLACES[id].name }) : tr('Repositórios')} list={repos} />)}
            {home.notes.map((n) => <Note key={n}>{n}</Note>)}
          </>}
        </Query>
      </div>
      <div className="side-foot">
        <Button id="open-settings" variant="ghost" onClick={() => openDialog({ kind: 'settings' })}><Settings className="icon" />{tr('Configurações')}</Button>
        <span className="spacer" />
        <IconButton id="toggle-theme" label={dark ? tr('Usar tema claro (t)') : tr('Usar tema escuro (t)')} onClick={toggleTheme}>{dark ? <Sun className="icon" /> : <Moon className="icon" />}</IconButton>
        <IconButton id="open-help" label={tr('Atalhos de teclado')} title={tr('Atalhos de teclado (?)')} onClick={() => openDialog({ kind: 'help' })}><Keyboard className="icon" /></IconButton>
      </div>
    </nav>
  );
}
