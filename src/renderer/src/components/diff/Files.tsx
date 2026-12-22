// Abas Código e Testes: barra, árvore e a lista de arquivos.
import { Check, ChevronLeft, ChevronRight, Columns2, File as FileIcon, FilePen, Files as FilesIcon, Folder, GitCommitHorizontal, ListTree, MessageSquare, Rows2, Search, Target, WandSparkles } from 'lucide-react';
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { choreOf, flattenTree, type TreeNode } from '../../../../shared/patch.ts';
import type { Chore, Draft, FileStatus, Finding, Thread } from '../../../../shared/types.ts';
import { belongs, type Diff, type DiffFile, type DiffView, findingKey, type Group, groupsOf, type Hit, isViewed, type Order, orderedFiles, orderOf, type Range, searchDiff, type SymbolHit } from '@/lib/diff';
import { ago, LABELS, plural } from '@/lib/format';
import { useDiscussion } from '@/lib/queries';
import { currentKey, goToFile, rangeValue, setBlank, setOrder, setRange, setDiffView, startComment, toggleSingle, toggleTree, useApp, useDiff, useFindings, useReview } from '@/lib/store';
import { inspectClick } from '@/lib/inspect';
import { Banner, Chevron, CommitList, Empty, markFound, Rich } from '../text';
import { Count } from '../ui/badge';
import { Button, IconButton } from '../ui/button';
import { Input, Select } from '../ui/field';
import { FILE_ICON, FileSection } from './FileSection';
import { CHORE, KIND } from './Inline';
import { TestsNote } from './TestsNote';
import { TestsRun } from './TestsRun';
import { tr } from '../../../../shared/i18n.ts';

// ---------- Árvore ----------
const STATUS_TEXT: Record<FileStatus, string> = { added: tr('adicionado'), removed: tr('removido'), modified: tr('modificado'), renamed: tr('renomeado'), copied: tr('copiado'), 'type changed': tr('tipo alterado') };
interface TreeData { q: string; diff: Diff; findings: Finding[]; chores: Chore[]; talks: { path: string; line: number | null; side: Draft['side'] }[] }
const hit = (f: DiffFile, q: string) => !q || f.path.toLowerCase().includes(q);
const anyHit = (n: TreeNode<DiffFile>, q: string): boolean => n.files.some((f) => hit(f, q)) || n.dirs.some((d) => anyHit(d, q));

function TreeFile({ f, showDir, data: { q, diff, findings, chores, talks } }: { f: DiffFile; showDir?: boolean; data: TreeData }) {
  const seen = useApp((s) => isViewed(f, s.work.viewed)), current = useApp((s) => s.current === f.key);
  const own = findings.filter((x) => x.file === f.path && belongs(diff, f, x.line));
  const comments = talks.filter((t) => t.path === f.path && belongs(diff, f, t.line, t.side)).length;
  const worst = (['critical', 'high', 'medium', 'low'] as const).find((s) => own.some((x) => x.severity === s));
  const cut = f.path.lastIndexOf('/'), Icon = seen ? Check : (FILE_ICON[f.status] ?? FilePen);
  return (
    <button className={`tree-file ${seen ? 'seen' : ''}`} title={`${f.path} (${STATUS_TEXT[f.status]})`} aria-current={current || undefined} hidden={!hit(f, q)} onClick={() => goToFile(f)}>
      <Icon className={`icon ${f.status}`} /><span className="nav-title">{f.path.slice(cut + 1)}{showDir && cut > 0 && <span className="muted"> {f.path.slice(0, cut)}</span>}</span>
      {comments > 0 && <Count title={plural(comments, tr('conversa ou rascunho'), tr('conversas ou rascunhos'))}><MessageSquare className="icon" />{comments}</Count>}
      {Object.entries(KIND).map(([kind, { icon: KindIcon, title }]) => own.some((x) => x.kind === kind) && <span key={kind} className="kind" title={title}><KindIcon className="icon" /></span>)}
      {chores.length > 0 && choreOf(f.path, diff.prHunks[f.path] ?? [], chores) === 'all' && <span className="kind" title={CHORE.all}><CHORE.icon className="icon" /></span>}
      {worst && <span className={`dot ${worst}`} title={plural(own.length, tr('problema apontado pelo Claude'), tr('problemas apontados pelo Claude'))} />}
    </button>
  );
}
function TreeDir({ node, data }: { node: TreeNode<DiffFile>; data: TreeData }) {
  return (
    <details open hidden={!anyHit(node, data.q)}>
      <summary><Chevron /><Folder className="icon" /><span className="nav-title">{node.name}</span></summary>
      <div className="tree-children">{node.dirs.map((d) => <TreeDir key={d.name} node={d} data={data} />)}{node.files.map((f) => <TreeFile key={f.key} f={f} data={data} />)}</div>
    </details>
  );
}
const TreeGroup = ({ g, order, data }: { g: Group; order: Order; data: TreeData }) => (
  <details open hidden={!anyHit(g, data.q)}>
    <summary title={g.name}><Chevron />{order === 'goal' ? <Target className="icon" /> : <span className={`dot ${g.attention ?? 'unchanged'}`} title={LABELS.attention[g.attention ?? ''] ?? ''} />}<span className="nav-title">{g.name}</span></summary>
    <div className="tree-children">{g.files.map((f) => <TreeFile key={f.key} f={f} showDir data={data} />)}</div>
  </details>
);

// ---------- Busca ----------
const SIGN = { add: '+', del: '−', ctx: ' ' }, SAID = { add: tr('linha adicionada'), del: tr('linha removida'), ctx: tr('linha sem mudança') };
const jump = (h: Hit, size: number) => markFound(goToFile(h.file, h.line, h.side), h.text, h.at, size);
function HitRow({ h, size, current }: { h: Hit; size: number; current: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => void (current && ref.current!.scrollIntoView({ block: 'nearest' })), [current]);
  // o que foi achado precisa caber na largura da árvore
  const from = h.at > 16 ? h.at - 12 : h.text.search(/\S/);
  return (
    <button ref={ref} className={`hit ${h.type}`} aria-current={current || undefined} title={`${h.file.path}${h.line ? `:${h.line}` : ''}, ${SAID[h.type]}\n${h.text.trim().slice(0, 300)}`} onClick={() => jump(h, size)}>
      <span className="hit-line">{h.line}</span><span className="hit-sign">{SIGN[h.type]}</span>
      <code>{h.at > 16 && '…'}{h.text.slice(from, h.at)}<mark>{h.text.slice(h.at, h.at + size)}</mark>{h.text.slice(h.at + size, h.at + size + 120)}</code>
    </button>
  );
}
function Results({ symbols, hits, total, size, at }: { symbols: SymbolHit[]; hits: Hit[]; total: number; size: number; at: number }) {
  const files = [...Map.groupBy(hits, (h) => h.file.path)];
  return <>
    {symbols.length > 0 && <section id="found-symbols"><h3>{tr('Símbolos')}{' '}<Count>{symbols.length}</Count></h3>
      {symbols.slice(0, 30).map((s) => <button key={`${s.file.path}:${s.name}`} className="hit symbol" title={`${s.file.path}${s.line ? `:${s.line}` : ''}`} onClick={() => jump({ ...s, at: s.text.indexOf(s.name) }, s.name.length)}><code>{s.name}</code><span className="muted">{s.kind}{s.type === 'del' && ', removido'}</span></button>)}
    </section>}
    {total > 0 && <section id="found-text"><h3>{tr('No código')}{' '}<Count>{total}</Count></h3>
      {files.map(([path, list]) => <details key={path} open><summary title={path}><Chevron /><span className="nav-title">{path.slice(path.lastIndexOf('/') + 1)}</span><Count>{list.length}</Count></summary>{list.map((h) => <HitRow key={`${h.side}${h.file.key}${hits.indexOf(h)}`} h={h} size={size} current={hits[at] === h} />)}</details>)}
      {total > hits.length && <p className="muted">{tr('Mostrando as primeiras')}{' '}{hits.length}{tr('. Refine a busca para ver as outras.')}</p>}
    </section>}
  </>;
}

function Tree({ groups, order, diff, threads }: { groups: Group[]; order: Order; diff: Diff; threads: Thread[] }) {
  const filter = useApp((s) => s.search), query = useDeferredValue(filter), [at, setAt] = useState(-1);
  const found = useMemo(() => searchDiff(diff, query), [diff, query]), size = query.trim().length;
  useEffect(() => {
    setAt(-1);
    markFound();
  }, [found]);
  const walk = (delta: number) => {
    const n = found.hits.length;
    if (!n) return;
    const next = at < 0 ? (delta > 0 ? 0 : n - 1) : (at + delta + n) % n;
    setAt(next);
    jump(found.hits[next], size);
  };
  const review = useReview(), findings = useFindings(), drafts = useApp((s) => s.work.drafts), dismissed = useApp((s) => s.work.dismissed);
  const data: TreeData = { q: filter.trim().toLowerCase(), diff, findings: findings.filter((f) => !dismissed.includes(findingKey(f))), chores: review?.chores ?? [], talks: [...threads.filter((t) => !t.resolved), ...drafts] };
  return (
    <aside id="tree-pane" aria-label={tr('Arquivos alterados')}>
      <div className="search"><Search className="icon" /><Input id="tree-filter" className="w-full pl-[31px]" type="search" aria-label={tr('Buscar arquivos, símbolos e texto na PR')} placeholder={tr('Buscar na PR')} title={tr('Arquivos, símbolos e texto nas linhas do diff (Ctrl+F). Enter vai à próxima ocorrência; Shift+Enter, à anterior')} spellCheck={false} value={filter} onChange={(e) => useApp.setState({ search: e.target.value })} onKeyDown={(e) => {
        if (e.key === 'Enter') walk(e.shiftKey ? -1 : 1);
        if (e.key === 'Escape' && !filter) e.currentTarget.blur();
      }} /></div>
      {size > 1 && <p id="found-count" className="muted" role="status">{!found.total ? tr('Nenhuma ocorrência nas linhas do diff.') : at < 0 ? plural(found.total, tr('ocorrência'), tr('ocorrências')) : tr('{v0} de {length}', { v0: at + 1, length: found.hits.length })}</p>}
      <div id="tree">
        {order !== 'folder' ? groups.map((g) => <TreeGroup key={g.name} g={g} order={order} data={data} />) : <>{groups[0].dirs.map((d) => <TreeDir key={d.name} node={d} data={data} />)}{groups[0].files.map((f) => <TreeFile key={f.key} f={f} data={data} />)}</>}
        <Results {...found} size={size} at={at} />
      </div>
    </aside>
  );
}

// ---------- Barra ----------
function useRanges(range: Range | null): [string, string][] {
  const pr = useApp((s) => s.pr)!, saved = useApp((s) => s.saved), { data: discussion } = useDiscussion();
  if (pr.unavailable) return [];
  const list: [string | undefined, string][] = [[discussion?.lastReview?.sha, tr('Desde sua última revisão')]];
  if (saved) list.push(saved.stale ? [saved.sha, tr('Desde a última análise')] : [saved.review.update?.since, tr('Desde a análise anterior')]);
  list.push([range?.since, tr('Desde um commit anterior')]);
  return list.filter((r): r is [string, string] => !!r[0] && r[0] !== pr.sha).filter(([sha], i, all) => all.findIndex((r) => r[0] === sha) === i);
}
const VIEWS: [DiffView, typeof Rows2, string, string][] = [
  ['unified', Rows2, tr('Unificado'), tr('Unificado: as duas versões em uma coluna')],
  ['split', Columns2, tr('Lado a lado'), tr('Lado a lado: a versão antiga à esquerda e a nova à direita')],
  ['smart', WandSparkles, tr('Inteligente'), tr('Inteligente: lado a lado só quando o arquivo tem linhas removidas e adicionadas; unificado quando só entrou ou só saiu código')],
];
function Bar({ files, order }: { files: DiffFile[]; order: Order }) {
  const review = useReview(), range = useApp((s) => s.range), busy = useApp((s) => s.rangeBusy), view = useApp((s) => s.diffView), blank = useApp((s) => s.blank), single = useApp((s) => s.single);
  const commits = useApp((s) => s.pr!.commits) ?? [], ranges = useRanges(range);
  const seen = useApp((s) => files.filter((f) => isViewed(f, s.work.viewed)).length);
  return (
    <div id="files-bar">
      <IconButton id="tree-toggle" label={tr('Mostrar ou ocultar a árvore')} onClick={toggleTree}><ListTree className="icon" /></IconButton>
      <Select id="order" className="py-[3px]" aria-label={tr('Ordem dos arquivos')} disabled={!review} value={order} onChange={(e) => {
        setOrder(e.target.value as Order);
        document.getElementById('content')!.scrollTop = 0;
      }} title={!review ? tr('Analise a PR para agrupar por problema ou domínio') : !review.goals ? tr('Esta análise é anterior ao agrupamento por problema. Analise de novo para usá-lo') : range?.commit ? tr('O agrupamento por problema vale para a PR inteira') : tr('Ordem dos arquivos')}>
        <option value="folder">{tr('Por pasta')}</option><option value="domain">{tr('Por domínio')}</option><option value="goal" disabled={!review?.goals?.length || !!range?.commit}>{tr('Por problema')}</option>
      </Select>
      {(ranges.length > 0 || commits.length > 1) && (
        <Select id="range" className="py-[3px]" aria-label={tr('Mudanças mostradas')} title={tr('Mudanças mostradas')} disabled={busy} value={rangeValue(range)} onChange={(e) => setRange(e.target.value)}>
          <option value="">{tr('Todas as mudanças')}</option>
          {ranges.map(([sha, label]) => <option key={sha} value={sha}>{label} ({sha.slice(0, 7)})</option>)}
          {commits.length > 1 && <optgroup label={tr('Um commit por vez')}>{commits.map((c, i) => <option key={c.sha} value={`commit:${c.sha}`}>{i + 1}. {c.title}</option>)}</optgroup>}
        </Select>
      )}
      <div className="segmented" role="group" aria-label={tr('Forma de ver os arquivos')}>
        {VIEWS.map(([id, Icon, name, title]) => <Button key={id} id={`view-${id}`} size="sm" title={title} aria-pressed={view === id} onClick={() => setDiffView(id)}><Icon className="icon" /><span>{name}</span></Button>)}
      </div>
      <Button id="single" size="sm" title={tr('Mostra só um arquivo; a árvore, j e k trocam de arquivo')} aria-pressed={single} onClick={() => {
        toggleSingle();
        document.getElementById('content')!.scrollTop = 0;
      }}><FileIcon className="icon" /><span>{tr('Um por vez')}</span></Button>
      <label title={tr('Esconde linhas em que só o espaço mudou. Em Python, YAML e outras em que o recuo tem significado, só ignora o espaço no fim da linha.')}><input id="blank" type="checkbox" checked={blank} onChange={(e) => setBlank(e.target.checked)} />{' '}{tr('Ocultar espaços')}</label>
      <span className="spacer" />
      <progress id="progress" aria-labelledby="progress-text" max={files.length || 1} value={seen} /><span id="progress-text" className="muted">{seen}{' '}{tr('de')}{' '}{files.length}{' '}{tr('vistos')}</span>
    </div>
  );
}

// ---------- Aviso do recorte escolhido ----------
const SeeAll = () => <Button variant="link" onClick={() => setRange('')}>{tr('Ver todas as mudanças da PR')}</Button>;
function RangeNote({ range }: { range: Range }) {
  const list = useApp((s) => s.pr!.commits) ?? [];
  if (!range.commit) return (
    <Banner icon={GitCommitHorizontal} info>
      <p><strong>{range.commits.length ? `${plural(range.commits.length, 'commit novo', 'commits novos')} desde ${range.since!.slice(0, 7)}` : tr('Nenhum commit próprio da PR desde {v0}', { v0: range.since!.slice(0, 7) })}</strong></p>
      {range.commits.length > 0 && <CommitList commits={range.commits} />}
      {range.approximate && <p>{tr('A branch de destino mudou os mesmos trechos que a PR, então pode haver aqui mudanças que vieram dela.')}</p>}
      <SeeAll />
    </Banner>
  );
  const i = list.findIndex((c) => c.sha === range.commit), c = list[i];
  if (!c) return null;
  const jump = (to: number) => ({ disabled: !list[to], onClick: () => void setRange(`commit:${list[to].sha}`) });
  return (
    <div className="banner info"><GitCommitHorizontal className="icon" />
      <div><p><strong>{tr('Commit')}{' '}{i + 1}{' '}{tr('de')}{' '}{list.length}: {c.title}</strong><span className="muted"> {c.sha.slice(0, 7)}, {c.author}, {ago(c.date)}</span></p>{c.body && <p className="plain">{c.body}</p>}<SeeAll /></div>
      <span className="spacer" /><IconButton label={tr('Commit anterior')} {...jump(i - 1)}><ChevronLeft className="icon" /></IconButton><IconButton label={tr('Próximo commit')} {...jump(i + 1)}><ChevronRight className="icon" /></IconButton>
    </div>
  );
}

// ---------- Seleção de linhas: pressionar no botão, arrastar e soltar ----------
function useLineSelection(diff: Diff) {
  const latest = useRef(diff);
  latest.current = diff;
  useEffect(() => {
    interface Spot { key: string; side: Draft['side']; hunk: string; line: number }
    let drag: (Spot & { to: number }) | null = null;
    const box = document.getElementById('diffs')!;
    const spotAt = (e: Event): Spot | null => {
      const td = (e.target as Element).closest<HTMLElement>('td.code[data-hunk]');
      const { side, hunk, line } = td?.dataset ?? {};
      return td && { key: td.closest<HTMLElement>('[data-key]')!.dataset.key!, side: side as Draft['side'], hunk: hunk!, line: Number(line) };
    };
    const paint = () => {
      for (const td of box.querySelectorAll('td.selecting')) td.classList.remove('selecting');
      if (!drag) return;
      const [a, b] = [Math.min(drag.line, drag.to), Math.max(drag.line, drag.to)];
      for (const td of box.querySelectorAll<HTMLElement>(`[data-key="${CSS.escape(drag.key)}"] td.code[data-hunk][data-side="${drag.side}"]`)) if (Number(td.dataset.line) >= a && Number(td.dataset.line) <= b) td.classList.add('selecting');
    };
    const down = (e: PointerEvent) => {
      const spot = !e.button && (e.target as Element).closest('.add-comment') && spotAt(e);
      if (!spot) return;
      e.preventDefault();
      drag = { ...spot, to: spot.line };
      paint();
    };
    const over = (e: PointerEvent) => {
      const spot = drag && spotAt(e);
      if (!drag || !spot || spot.key !== drag.key || spot.side !== drag.side || spot.hunk !== drag.hunk) return;
      drag.to = spot.line;
      paint();
    };
    const up = () => {
      if (!drag) return;
      const { key, side, line, to } = drag;
      drag = null;
      paint();
      const file = latest.current.files.find((f) => f.key === key);
      if (file) startComment(file, side, line, to);
    };
    box.addEventListener('pointerdown', down);
    box.addEventListener('pointerover', over);
    window.addEventListener('pointerup', up);
    return () => {
      box.removeEventListener('pointerdown', down);
      box.removeEventListener('pointerover', over);
      window.removeEventListener('pointerup', up);
    };
  }, []);
}
// Marca na árvore o arquivo que está à vista.
function useSpy(visible: boolean, ...deps: unknown[]) {
  useEffect(() => {
    if (!visible) return;
    const content = document.getElementById('content')!;
    let queued = 0;
    const spy = () => void (queued ||= requestAnimationFrame(() => {
      queued = 0;
      useApp.setState({ current: currentKey() });
    }));
    spy();
    content.addEventListener('scroll', spy);
    return () => {
      cancelAnimationFrame(queued);
      content.removeEventListener('scroll', spy);
    };
  }, [visible, ...deps]);
}

// No modo um por vez: onde se está e os vizinhos.
function Step({ list, i }: { list: DiffFile[]; i: number }) {
  const go = (to: number) => ({ disabled: !list[to], onClick: () => void goToFile(list[to]) });
  return (
    <nav className="single-step" aria-label={tr('Arquivos')}>
      <Button {...go(i - 1)}><ChevronLeft className="icon" />{tr('Anterior')}</Button>
      <span className="muted">{tr('Arquivo {n} de {total}', { n: i + 1, total: list.length })}</span>
      <Button {...go(i + 1)}>{tr('Próximo')}<ChevronRight className="icon" /></Button>
    </nav>
  );
}

const NONE: Thread[] = [];
export function Files({ visible, section }: { visible: boolean; section: 'code' | 'tests' }) {
  const pr = useApp((s) => s.pr)!, review = useReview(), diff = useDiff(), tree = useApp((s) => s.tree), want = useApp((s) => s.order);
  const threads = useDiscussion().data?.threads ?? NONE;
  const { range } = diff, order = orderOf(want, review, range);
  const files = useMemo(() => diff.files.filter((f) => f.test === (section === 'tests')), [diff, section]);
  const groups = useMemo(() => groupsOf(files, order, review), [files, order, review]);
  const single = useApp((s) => s.single), current = useApp((s) => s.current);
  const list = useMemo(() => orderedFiles(groups), [groups]), at = Math.max(0, list.findIndex((f) => f.key === current)), shown = single ? list[at] : null;
  useEffect(() => void (shown && shown.key !== current && useApp.setState({ current: shown.key })), [shown, current]); // a árvore marca o que está à vista
  useLineSelection(diff);
  useSpy(visible && !single, groups);

  return (
    <div className={`files-grid ${tree ? '' : 'no-tree'}`}>
      <Bar files={files} order={order} />
      <Tree groups={groups} order={order} diff={diff} threads={threads} />
      <div id="diffs" onClick={inspectClick} onPointerDown={(e) => {
        const td = (e.target as Element).closest<HTMLTableCellElement>('.split td.code');
        if (td) td.closest('table')!.dataset.pick = td.cellIndex < 2 ? 'left' : 'right'; // a seleção fica na coluna em que começou
      }}>
        {range && <RangeNote range={range} />}
        {section === 'tests' && <><TestsRun /><TestsNote diff={diff} /></>}
        {shown ? <><Step list={list} i={at} /><FileSection key={shown.key} diff={diff} file={shown} threads={threads} /><Step list={list} i={at} /></> : groups.map((g, i) => (
          <Fragment key={i}>
            {g.goal && <header className="goal-head" data-goal={g.index}><Target className="icon" /><div><h2><Rich text={g.goal.title} /></h2><p><Rich text={g.goal.problem} /></p></div></header>}
            {flattenTree(g).map((f) => <FileSection key={f.key} diff={diff} file={f} threads={threads} />)}
          </Fragment>
        ))}
        {!files.length && <Empty icon={FilesIcon} text={range ? tr('O conteúdo da PR não mudou desde esse commit.') : pr.unavailable ? tr('O diff não está disponível agora.') : section === 'tests' ? tr('Nenhum arquivo de teste para mostrar.') : diff.files.length ? tr('Esta PR só altera testes.') : tr('Nenhuma diferença em relação à branch de destino.')} />}
      </div>
    </div>
  );
}
