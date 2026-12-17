// O que aparece entre as linhas do diff: conversas, problemas do Claude, rascunhos e o campo de comentário.
import { BrushCleaning, Check, CodeXml, Gauge, Gem, ListTodo, type LucideIcon, MessageSquare, MessageSquarePlus, Pencil, Send, ShieldAlert, Sparkles, StickyNote, TabletSmartphone, Trash2, UserRound, X } from 'lucide-react';
import { useState } from 'react';
import { linesAt, splitSuggestions, suggestionBlock } from '../../../../shared/patch.ts';
import type { Draft, Finding, FindingKind, Thread as ThreadData, Todo } from '../../../../shared/types.ts';
import { api } from '@/lib/api';
import { type Diff, type DiffFile, isCurrent } from '@/lib/diff';
import { ago, LABELS, plural } from '@/lib/format';
import { changeTodos, hostName, reloadDiscussion } from '@/lib/queries';
import { closeComposer, openComposer, openDialog, removeDraft, saveDraft, setText, updateWork, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { RemoteHtml, Rich } from '../text';
import { FixButton } from '../Fix';
import { Chip, Tag } from '../ui/badge';
import { Button, IconButton } from '../ui/button';
import { Textarea } from '../ui/field';

export const KIND: Partial<Record<FindingKind, { icon: LucideIcon; name: string; bar: string; title: string }>> = {
  security: { icon: ShieldAlert, name: 'Segurança', bar: 'breach', title: 'Tem brecha de segurança' },
  fragile: { icon: Gem, name: 'Preciosista', bar: 'fragile', title: 'Tem código preciosista' },
  responsive: { icon: TabletSmartphone, name: 'Responsividade', bar: 'layout', title: 'Quebra em alguma largura de tela' },
  fluid: { icon: Gauge, name: 'Fluidez', bar: 'layout', title: 'Pode travar, piscar ou pular' },
};

// O mesmo comportamento, escrito de outra forma.
export const CHORE = { icon: BrushCleaning, all: 'Chore: todas as mudanças do arquivo mantêm o comportamento, segundo o Claude', some: 'Parte das mudanças mantém o comportamento, segundo o Claude' };
export const ChoreText = ({ why }: { why: string }) => <><BrushCleaning className="icon" /><strong>Chore</strong><span><Rich text={why} /></span></>;

// Texto de um comentário, com as sugestões de código à parte.
export const CommentBody = ({ body }: { body: string }) => splitSuggestions(body).map((p, i) => (p.suggestion !== undefined
  ? <div key={i} className="suggestion"><div className="suggestion-head"><CodeXml className="icon" />Sugestão de código</div><pre>{p.suggestion || '(remover estas linhas)'}</pre></div>
  : <p key={i} className="plain"><Rich text={p.text} /></p>));

export function Thread({ t }: { t: ThreadData }) {
  const pr = useApp((s) => s.pr)!, text = useApp((s) => s.replies[t.id] ?? '');
  const [open, setOpen] = useState(!t.resolved);
  const setReply = (value: string) => useApp.setState((s) => ({ replies: { ...s.replies, [t.id]: value } }));
  return (
    <details className="note thread" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><MessageSquare className="icon" />{t.comments[0]?.author ?? ''}: {plural(t.comments.length, 'comentário', 'comentários')}{t.resolved && <Chip>Resolvida</Chip>}{t.outdated && <Chip>Desatualizada</Chip>}</summary>
      {t.comments.map((c) => <div key={c.id} className="comment"><div className="comment-head"><UserRound className="icon" /><strong>{c.author}</strong><span className="muted">{ago(c.date)}</span></div><RemoteHtml html={c.html} /></div>)}
      <div className="reply">
        <Textarea rows={2} placeholder="Responder…" aria-label="Responder à conversa" value={text} onChange={(e) => setReply(e.target.value)} />
        <div className="row">
          <Button run={async () => {
            await api.reply(pr.id, t.comments[0].id, text);
            setReply('');
            toast(`Resposta publicada no ${hostName(pr.repo)}.`);
            await reloadDiscussion();
          }}><Send className="icon" />Responder</Button>
          <Button run={async () => {
            await api.resolve(pr.id, t.id, !t.resolved);
            setOpen(t.resolved);
            await reloadDiscussion();
          }}><Check className="icon" />{t.resolved ? 'Reabrir conversa' : 'Resolver conversa'}</Button>
        </div>
      </div>
    </details>
  );
}

const where = (d: Pick<Draft, 'side' | 'start' | 'line'>) => `${d.start < d.line ? `linhas ${d.start} a ${d.line}` : `linha ${d.line}`}${d.side === 'LEFT' ? ' (versão antiga)' : ''}`;

export function DraftNote({ d, diff, file }: { d: Draft; diff: Diff; file: DiffFile }) {
  const current = isCurrent(diff, d);
  return (
    <div className="note draft">
      <div className="comment-head">
        <Pencil className="icon" /><strong>Seu rascunho</strong><span className="muted">{where(d)}</span>{!current && <Chip className="medium">O código mudou: refaça ou exclua</Chip>}<span className="spacer" />
        {current && <IconButton label="Editar rascunho" onClick={() => openComposer(file, { side: d.side, start: d.start, line: d.line, editing: d }, d.body)}><Pencil className="icon" /></IconButton>}
        <IconButton label="Excluir rascunho" onClick={() => removeDraft(d)}><Trash2 className="icon" /></IconButton>
      </div>
      <CommentBody body={d.body} />
    </div>
  );
}

export function TodoNote({ t, lost }: { t: Todo; lost: boolean }) {
  return (
    <div className={`note ${t.note ? 'mine' : 'todo'}`} id={`todo-${t.id}`}>
      <div className="comment-head">
        {t.note ? <StickyNote className="icon" /> : <ListTodo className="icon" />}<strong>{t.note ? 'Nota' : 'TODO'}, só nesta máquina</strong><span className="muted">{where({ ...t.code!, line: t.code!.end })}</span>{lost && <Chip className="medium">Este código mudou ou não está no diff</Chip>}<span className="spacer" />
        {!t.note && <Button size="sm" run={() => changeTodos((list) => list.map((x) => (x.id === t.id ? { ...x, done: true } : x)))}><Check className="icon" />Concluir</Button>}
        <IconButton label={t.note ? 'Editar nota' : 'Editar TODO'} onClick={() => openDialog({ kind: 'todo', todo: t })}><Pencil className="icon" /></IconButton>
      </div>
      <p className="plain"><Rich text={t.text} /></p>
    </div>
  );
}

export function FindingNote({ f, diff, file }: { f: Finding; diff: Diff; file: DiffFile }) {
  const pr = useApp((s) => s.pr)!;
  const kind = f.kind && KIND[f.kind], Icon = kind?.icon ?? Sparkles;
  const canComment = !!f.line && !!linesAt(diff.prHunks[file.path] ?? [], 'RIGHT', f.line, f.line);
  const text = `${f.title}\n\n${f.detail}\n\n${f.suggestion}`;
  const use = () => {
    if (canComment) return openComposer(file, { side: 'RIGHT', start: f.line!, line: f.line! }, text);
    updateWork((w) => ({ ...w, body: [w.body, `\`${f.file}${f.line ? `:${f.line}` : ''}\`: ${text}`].filter(Boolean).join('\n\n') }));
    toast(`Incluído ${pr.local ? 'nas suas anotações' : 'no resumo da sua revisão'}, porque a linha não faz parte do diff.`);
  };
  return (
    <div className={`note finding ${f.severity}`}>
      <div className="comment-head">
        <Icon className="icon" /><strong><Rich text={f.title} /></strong>{kind && <Chip>{[kind.name, f.label].filter(Boolean).join(': ')}</Chip>}{f.isNew && <Chip className="info">Novo</Chip>}<Tag className={f.severity}>{LABELS.severity[f.severity]}</Tag><span className="spacer" />
        <IconButton label="Dispensar este problema" onClick={() => openDialog({ kind: 'dismiss', finding: f })}><X className="icon" /></IconButton>
      </div>
      <p><Rich text={f.detail} /></p><p><strong>Sugestão: </strong><Rich text={f.suggestion} /></p>
      <div className="row">{(pr.number || pr.local) && <Button onClick={use}><MessageSquarePlus className="icon" />{canComment ? (pr.local ? 'Transformar em anotação' : 'Transformar em comentário') : pr.local ? 'Incluir nas anotações' : 'Incluir no resumo da revisão'}</Button>}<FixButton f={f} /></div>
    </div>
  );
}

export function ComposerBox({ path, diff }: { path: string; diff: Diff }) {
  const c = useApp((s) => s.composers[path]), text = useApp((s) => s.texts[path] ?? '');
  if (!c) return null;
  const input = () => document.querySelector<HTMLTextAreaElement>('.composer textarea');
  const save = () => (text.trim() ? saveDraft(path) : input()?.focus());
  return (
    <div className="note composer">
      <div className="comment-head"><MessageSquarePlus className="icon" /><strong>Comentar na{c.start < c.line ? 's' : ''} {where(c)}</strong></div>
      <Textarea key={`${c.side}${c.start}:${c.line}`} autoFocus className="font-mono text-[13px]/normal" rows={Math.min(20, Math.max(4, text.split('\n').length + 1))} placeholder="Escreva um comentário. Aceita Markdown." aria-label="Comentário" value={text} onChange={(e) => setText(path, e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
        if (e.key === 'Escape' && !text.trim()) closeComposer(path);
      }} />
      <div className="row">
        {c.side === 'RIGHT' && <Button onClick={() => {
          setText(path, [text.trim(), suggestionBlock(linesAt(diff.prHunks[path] ?? [], c.side, c.start, c.line) ?? [])].filter(Boolean).join('\n\n'));
          input()?.focus();
        }}><CodeXml className="icon" />Sugerir código</Button>}
        <span className="spacer" /><Button onClick={() => closeComposer(path)}>Cancelar</Button><Button variant="primary" title="Ctrl+Enter" onClick={save}>Adicionar à revisão</Button>
      </div>
    </div>
  );
}
