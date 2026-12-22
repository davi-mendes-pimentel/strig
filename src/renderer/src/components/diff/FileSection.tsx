// Um arquivo do diff. O conteúdo só é desenhado quando chega perto da tela.
import { ChevronRight, Copy, Eye, FileMinus, FilePen, FilePlus, FileSymlink, type LucideIcon, MessageSquarePlus, UnfoldVertical } from 'lucide-react';
import { Fragment, memo, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { choreOf, hunkGoals, linesAt } from '../../../../shared/patch.ts';
import type { Chore, FileStatus, Finding, Line, Moved, Side, Thread as ThreadData } from '../../../../shared/types.ts';
import { anchorOf, belongs, canAnchor, type Diff, type DiffFile, findingKey, goalName, isCurrent, isSeenRow, isSplit, isViewed, type LineRow, type Mark, rowsOf, seenCount, seenLines, startsOpen, whereIs } from '@/lib/diff';
import { nf, plural, same } from '@/lib/format';
import { useTodos } from '@/lib/queries';
import { composerIn, goTo, markViewed, patchUi, reveal, setSeen, toggleSeen, useApp, useFindings, useReview } from '@/lib/store';
import { toast } from '@/lib/toast';
import { CodeText } from '../text';
import { Chip } from '../ui/badge';
import { Button, IconButton } from '../ui/button';
import { CHORE, ChoreText, ComposerBox, DraftNote, FindingNote, KIND, Thread, TodoNote } from './Inline';
import { tr } from '../../../../shared/i18n.ts';

export const FILE_ICON: Partial<Record<FileStatus, LucideIcon>> = { added: FilePlus, removed: FileMinus, renamed: FileSymlink, copied: FileSymlink };

// ---------- Linhas ----------
function MovedChip({ moved: { path, line, size, indentOnly, first }, type, file }: { moved: Moved; type: Line['type']; file: DiffFile }) {
  if (!first) return null;
  const spot = path === file.path ? `linha ${line}` : `${path}:${line}`;
  if (type === 'add') return <Chip className="moved-chip">{indentOnly ? tr('{size} linhas iguais: só o lugar ou o recuo mudou', { size }) : tr('{size} linhas vieram de {spot}', { size, spot })}</Chip>;
  return !indentOnly && <button className="chip moved-chip" onClick={() => goTo(path, line)}>{size}{' '}{tr('linhas foram para')}{' '}{spot}</button>;
}
type NoteMarks = Map<string, Mark[]>; // por lado e linha
function CodeCell({ line, mark, notes, diff, file, hunk }: { line: Line; mark?: Mark; notes?: NoteMarks; diff: Diff; file: DiffFile; hunk: number | null }) {
  const anchor = anchorOf(diff, file, line);
  const comment = hunk !== null && canAnchor(diff, file, anchor);
  // Para inspecionar: a versão nova é a que o servidor de linguagem conhece; linha removida só existe na antiga.
  // Num commit antigo, uma linha que não existe mais fica sem inspeção.
  const known = line.type === 'del' ? !diff.range?.commit : !!anchor.line;
  return (
    <td className={`code ${line.type} ${line.moved ? 'moved' : ''}`} data-side={anchor.side} data-line={known ? anchor.line : undefined} data-hunk={comment ? hunk : undefined}>
      {comment && <button className="add-comment" tabIndex={-1} title={tr('Comentar. Arraste para escolher várias linhas')} aria-label={tr('Comentar na linha {line}', { line: anchor.line })}><MessageSquarePlus className="icon" /></button>}
      {line.moved && <MovedChip moved={line.moved} type={line.type} file={file} />}
      <CodeText text={line.text} language={file.language} mark={mark} notes={notes?.get(`${anchor.side}${anchor.line}`)} />
      {line.noEol && <span className="no-eol" title={tr('Sem quebra de linha no fim do arquivo')}> ⊘</span>}
    </td>
  );
}
const CodeRow = memo(function CodeRow({ row, bar, notes, split, diff, file }: { row: LineRow; bar: string; notes?: NoteMarks; split: boolean; diff: Diff; file: DiffFile }) {
  return (
    <tr className={bar} data-left={row.left} data-right={row.right ?? undefined}>
      {row.cells.map((line, i) => {
        if (!line) return <Fragment key={i}><td className="num blank" /><td className="code blank" /></Fragment>;
        const numbers = split ? [i ? line.new : line.old] : [line.old, line.new];
        // lado a lado, uma linha sem mudança aparece duas vezes; o comentário fica na direita
        return <Fragment key={i}>{numbers.map((n, j) => <td key={j} className={`num ${line.type}`}>{n}</td>)}<CodeCell line={line} mark={row.marks[i]} notes={notes} diff={diff} file={file} hunk={split && !i && line.type === 'ctx' ? null : row.hunk} /></Fragment>;
      })}
    </tr>
  );
});

const unfold = (key: string, peek: number[], from: number, to: number) => patchUi(key, { peek: [...peek, ...Array.from({ length: to - from + 1 }, (_, i) => from + i)] });

// Um bloco visto: uma linha só, que abre e fecha.
function SeenBar({ file, at, open, rows, span }: { file: DiffFile; at: string; open: boolean; rows: LineRow[]; span: number }) {
  const old = rows.flatMap((r) => r.left ?? []), now = rows.flatMap((r) => r.right ?? []), [from, to] = [(now[0] ?? old[0]), (now.at(-1) ?? old.at(-1))];
  return (
    <tr className="hunk seen-bar" data-at={at} data-lines={[...old.map((n) => `L${n}`), ...now.map((n) => `R${n}`)].join(' ')}>
      <td colSpan={span}><Button variant="link" aria-expanded={open} title={open ? tr('Recolher') : tr('Mostrar as linhas')} onClick={() => toggleSeen(file.key, at, !open)}><ChevronRight className="icon chevron" /><Eye className="icon" />{plural(rows.length, tr('linha vista'), tr('linhas vistas'))} ({from === to ? from : `${from} a ${to}`})</Button> <Button variant="link" onClick={() => setSeen({ key: file.key, old, new: now }, false)}>{tr('Desmarcar')}</Button></td>
    </tr>
  );
}

function FileBody({ diff, file, threads }: { diff: Diff; file: DiffFile; threads: ThreadData[] }) {
  const split = isSplit(useApp((s) => s.diffView), file), shown = useApp((s) => s.ui[file.key]?.shown), peek = useApp((s) => s.ui[file.key]?.peek), source = useApp((s) => s.sources[file.path]);
  const drafts = useApp((s) => s.work.drafts), dismissed = useApp((s) => s.work.dismissed), composer = composerIn(diff, file, useApp((s) => s.composers[file.path]));
  const review = useReview(), pr = useApp((s) => s.pr)!, { data: todos = [] } = useTodos();
  const rows = useMemo(() => rowsOf(diff, file, { split, shown, peek, source }), [diff, file, split, shown, peek, source]);
  const all = useFindings(), findings = all.filter((f) => f.file === file.path && !dismissed.includes(findingKey(f)) && belongs(diff, file, f.line));
  const { range } = diff;

  const spots = useMemo(() => todos.flatMap((t) => {
    if (t.done || t.code?.path !== file.path || !same(t.target!, pr)) return [];
    const from = whereIs(diff.prHunks[file.path] ?? [], t.code);
    return [{ t, code: t.code, from, line: from && from + t.code.end - t.code.start }];
  }), [todos, diff, file.path, pr]);
  // o trecho de cada nota fica grifado: só a parte escolhida, se for numa linha só
  const noted = useMemo(() => {
    const map: NoteMarks = new Map();
    for (const { t, code, from, line } of spots) for (let n = from ?? Infinity; t.note && line && n <= line; n++) {
      const text = linesAt(diff.prHunks[file.path], code.side, n, n)?.[0] ?? '', at = from === line ? Math.max(0, text.indexOf(code.code)) : text.search(/\S|$/);
      const end = from === line && text.includes(code.code) ? at + code.code.length : text.length, key = `${code.side}${n}`;
      map.set(key, [...(map.get(key) ?? []), { type: 'note', start: at, end }]);
    }
    return map.size ? map : undefined;
  }, [spots, diff, file.path]);
  const blocks = useApp((s) => s.work.seen), seenOpen = useApp((s) => s.ui[file.key]?.seenOpen);
  const seen = useMemo(() => seenLines(diff, file.path, blocks), [diff, file.path, blocks]);

  interface Note { side: Side; line: number | null; key: string; node: ReactNode }
  const endOf = (f: Finding) => (f.line && f.end && f.end > f.line && linesAt(file.hunks, 'RIGHT', f.line, f.end) ? f.end : f.line);
  const notes: Note[] = [
    ...threads.filter((t) => t.path === file.path && belongs(diff, file, t.line, t.side)).map((t) => ({ side: t.side, line: t.outdated || (range && t.side === 'LEFT') ? null : t.line, key: `t${t.id}`, node: <Thread t={t} /> })),
    ...findings.map((f) => ({ side: 'RIGHT' as const, line: endOf(f), key: `f${findingKey(f)}`, node: <FindingNote f={f} diff={diff} file={file} /> })),
    ...drafts.filter((d) => d.path === file.path && d !== composer?.editing && belongs(diff, file, d.line, d.side)).map((d, i) => ({ side: d.side, line: isCurrent(diff, d) && !(range && d.side === 'LEFT') ? d.line : null, key: `d${d.side}${d.line}:${i}`, node: <DraftNote d={d} diff={diff} file={file} /> })),
    ...spots.filter(({ line, code }) => belongs(diff, file, line, code.side)).map(({ t, code, line }) => ({ side: code.side, line: range && code.side === 'LEFT' ? null : line, key: `o${t.id}`, node: <TodoNote t={t} lost={!line} /> })),
    ...(composer ? [{ side: composer.side, line: composer.line, key: 'composer', node: <ComposerBox path={file.path} diff={diff} /> }] : []),
  ];
  const placed = new Set<Note>();
  const notesAt = (row: LineRow) => notes.filter((n) => {
    const here = !placed.has(n) && n.line !== null && n.line === (n.side === 'LEFT' ? row.left : row.right);
    if (here) placed.add(n);
    return here;
  });
  // barra ao lado das linhas de uma brecha ou de um trecho preciosista
  const bars = findings.flatMap((f) => (f.line && f.kind && KIND[f.kind] ? [{ from: f.line, to: f.end ?? f.line, name: KIND[f.kind]!.bar }] : []));
  const chores = (review?.chores ?? []).filter((c) => c.file === file.path);
  bars.push(...chores.flatMap((c) => (c.start ? [{ from: c.start, to: c.end ?? c.start, name: 'chore' }] : [])));
  // o motivo vem antes da primeira linha do trecho; uma linha removida vale pela que ficou no lugar
  const named = new Set<Chore>(), rights: (number | undefined)[] = [];
  rows.forEach((_, i) => {
    const at = rows.length - 1 - i, row = rows[at];
    rights[at] = (row.kind === 'line' ? row.right : null) ?? rights[at + 1];
  });
  const choresAt = (i: number) => chores.filter((c) => {
    const n = rights[i], here = !!c.start && !named.has(c) && !!n && n >= c.start && n <= (c.end ?? c.start);
    if (here) named.add(c);
    return here;
  });
  const barOf = (n?: number | null) => (n ? [...new Set(bars.filter((b) => n >= b.from && n <= b.to).map((b) => b.name))].join(' ') : '');
  const span = split ? 4 : 3;
  const isSeen = rows.map((row) => !range && row.kind === 'line' && isSeenRow(seen, row));
  let opened = false; // se o bloco visto por onde se está passando foi aberto
  const body = rows.map((row, i) => {
    if (row.kind === 'line') {
      const here = notesAt(row), starts = isSeen[i] && !isSeen[i - 1];
      if (starts) opened = !!seenOpen?.[row.key];
      const bar = starts && <SeenBar file={file} at={row.key} open={opened} rows={rows.slice(i, isSeen.indexOf(false, i) < 0 ? undefined : isSeen.indexOf(false, i)) as LineRow[]} span={span} />;
      // recolhido, o que foi escrito sobre ele continua à vista
      const notesHere = here.map((n) => <tr key={n.key} className="inline-row"><td colSpan={span}>{n.node}</td></tr>);
      if (isSeen[i] && !opened) return <Fragment key={row.key}>{bar}{notesHere}</Fragment>;
      return <Fragment key={row.key}>{bar}{choresAt(i).map((c) => <tr key={`c${c.start}`} className="chore-row"><td colSpan={span}><div><ChoreText why={c.why} /></div></td></tr>)}<CodeRow row={row} bar={`${barOf(row.right)}${isSeen[i] ? ' seen' : ''}`} notes={noted} split={split} diff={diff} file={file} />{notesHere}</Fragment>;
    }
    if (row.kind === 'gap') return <tr key={row.key} className="hunk"><td colSpan={span}><Button variant="link" title={tr('Mostrar mais 20 linhas')} onClick={() => reveal(file, row.i)}><UnfoldVertical className="icon" />{Number.isFinite(row.hidden) ? plural(row.hidden, tr('linha oculta'), tr('linhas ocultas')) : tr('Mostrar mais linhas')}</Button>{row.section && <code>{row.section}</code>}</td></tr>;
    // blocos do mesmo arquivo que tratam de outro problema: ficam recolhidos, com o nome dele
    const hunks = file.hunks.slice(row.from, row.to + 1), goals = review?.goals ?? [];
    const names = [...new Set(hunkGoals(file.path, hunks, goals).flatMap((own) => (own.length ? own : [null])))].map((i) => goalName(goals, i));
    return <tr key={row.key} className="hunk foreign"><td colSpan={span}><Button variant="link" title={tr('Mostrar aqui também')} onClick={() => unfold(file.key, peek ?? [], row.from, row.to)}><UnfoldVertical className="icon" />{plural(hunks.length, tr('bloco'), tr('blocos'))}{' '}{tr('de:')}{' '}{names.join('; ')}</Button></td></tr>;
  });
  return <>
    {chores.filter((c) => !c.start).map((c) => <div key={c.why} className="chore-note"><ChoreText why={c.why} /></div>)}
    {notes.filter((n) => !placed.has(n)).map((n) => <Fragment key={n.key}>{n.node}</Fragment>)}
    {rows.length ? (
      <table className={`diff ${split ? 'split' : 'unified'}`}>
        <colgroup>{split ? <><col className="n" /><col /><col className="n" /><col /></> : <><col className="n" /><col className="n" /><col /></>}</colgroup>
        <tbody>{body}</tbody>
      </table>
    ) : <p className="file-note">{file.onlyBlank ? tr('Só mudaram espaços em branco.') : file.binary ? tr('Arquivo binário.') : file.status === 'renamed' ? tr('Renomeado sem mudança no conteúdo.') : tr('Sem mudança de conteúdo para mostrar.')}</p>}
  </>;
}

// ---------- Arquivo ----------
export const FileSection = memo(function FileSection({ diff, file, threads }: { diff: Diff; file: DiffFile; threads: ThreadData[] }) {
  const ref = useRef<HTMLElement>(null);
  const ui = useApp((s) => s.ui[file.key]);
  const viewed = useApp((s) => isViewed(file, s.work.viewed)), initial = useApp((s) => startsOpen(file, s.work.viewed));
  const open = ui?.open ?? initial, rendered = !!ui?.rendered;
  useEffect(() => {
    if (!open || rendered) return;
    const observer = new IntersectionObserver(([e]) => e.isIntersecting && patchUi(file.key, { rendered: true }), { root: document.getElementById('content'), rootMargin: '800px' });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [open, rendered, file.key]);
  const Icon = FILE_ICON[file.status] ?? FilePen;
  const review = useReview(), chore = useMemo(() => choreOf(file.path, diff.prHunks[file.path] ?? [], review?.chores ?? []), [diff, file.path, review]);
  const blocks = useApp((s) => s.work.seen), { done, total } = useMemo(() => seenCount(file, seenLines(diff, file.path, blocks)), [diff, file, blocks]);
  const lines = file.hunks.reduce((n, h, i) => n + (!file.only || file.only.has(i) ? h.lines.length : 0) + 1, 0);
  return (
    <section ref={ref} className={`file ${open ? '' : 'closed'}`} data-key={file.key} data-path={file.path}>
      <header className="file-head">
        <IconButton label={tr('Mostrar ou ocultar o diff')} aria-expanded={open} className="border-0 p-0" onClick={() => patchUi(file.key, { open: !open })}><ChevronRight className="icon chevron" /></IconButton>
        <Icon className={`icon ${file.status}`} />
        <span className="file-path" title={file.path}>{file.previous && <span className="muted">{file.previous} → </span>}{file.path}</span>
        <IconButton label={tr('Copiar caminho')} run={async () => {
          await navigator.clipboard.writeText(file.path);
          toast(tr('Caminho copiado.'));
        }}><Copy className="icon" /></IconButton>
        <span className="spacer" />
        {file.only && <Chip title={tr('O arquivo trata de mais de um problema; aqui estão só os blocos deste')}>{file.only.size}{' '}{tr('de')}{' '}{plural(file.hunks.length, 'bloco', 'blocos')}</Chip>}
        {chore && <Chip title={CHORE[chore]}><CHORE.icon className="icon" />{chore === 'all' ? tr('Chore') : tr('Chore em parte')}</Chip>}
        {file.omitted && <Chip title={tr('O Claude não recebe o diff deste arquivo')}>{tr('Fora da análise:')}{' '}{file.omitted}</Chip>}
        <span className="plus">+{nf.format(file.additions)}</span><span className="minus">−{nf.format(file.deletions)}</span>
        {done > 0 && !viewed && !diff.range && <Chip className="seen-count" title={tr('Linhas alteradas que você já marcou como vistas')}><Eye className="icon" />{nf.format(done)}{' '}{tr('de')}{' '}{nf.format(total)}</Chip>}
        <label className="viewed"><input type="checkbox" checked={viewed} onChange={(e) => markViewed(file, e.target.checked)} />{tr('Visto')}</label>
      </header>
      {/* reserva espaço até o arquivo ser desenhado */}
      <div className="file-body" style={open && !rendered ? { minHeight: lines * 21 } : undefined}>{open && rendered && <FileBody diff={diff} file={file} threads={threads} />}</div>
    </section>
  );
});
