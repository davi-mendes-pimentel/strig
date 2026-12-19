// TODOs e notas: anotações só desta máquina. O TODO é uma tarefa, com ou sem código; a nota comenta um trecho. As listas ficam no menu; criar e editar, numa janela.
import { ChevronRight, ListPlus, Locate, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Todo } from '../../../shared/types.ts';
import { errorText, same } from '@/lib/format';
import { languageOf } from '@/lib/highlight';
import { changeTodos, repoName, useTodos } from '@/lib/queries';
import { goToTodo, newTodo, openDialog, prOf, useApp } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { CodeText } from './text';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { Textarea } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const edit = (todo: Todo) => openDialog({ kind: 'todo', todo });
const place = ({ code, target, title }: Todo) => [code && `${code.path.split('/').pop()}:${code.start}`, target && `${repoName(target.repo)} · ${title}`].filter(Boolean).join(' · ');
export const todoText = (t: Todo) => `${t.text} ${t.title ?? ''} ${t.target?.repo ?? ''} ${t.code?.path ?? ''}`.toLowerCase();

function Row({ t }: { t: Todo }) {
  const here = useApp((s) => same(t.target ?? { repo: '' }, s.pr));
  const leads = !!t.code || (!!t.target && !here);
  return (
    <div className="nav-row todo-row">
      {!t.note && <input type="checkbox" aria-label={tr('Concluir: {text}', { text: t.text })} checked={t.done} onChange={(e) => changeTodos((list) => list.map((x) => (x.id === t.id ? { ...x, done: e.target.checked } : x))).catch(report)} />}
      <button className="nav-item" title={`${t.text}${place(t) && `\n${place(t)}`}${leads ? tr('\nClique para ir até lá') : ''}`} onClick={() => (leads ? goToTodo(t) : edit(t))}>
        <span className="nav-text"><span className={`nav-title ${t.done ? 'line-through' : ''}`}>{t.text}</span>{place(t) && <span className="nav-sub">{place(t)}</span>}</span>
      </button>
      <IconButton label={t.note ? tr('Editar nota') : tr('Editar TODO')} className="reveal" onClick={() => edit(t)}><Pencil className="icon" /></IconButton>
    </div>
  );
}
export function TodoList({ q }: { q: string }) {
  const { data, error } = useTodos();
  if (error) return <p className="nav-note error">{errorText(error)}</p>;
  const list = (data ?? []).filter((t) => !t.note && todoText(t).includes(q)), done = list.filter((t) => t.done);
  return <>
    {list.filter((t) => !t.done).map((t) => <Row key={t.id} t={t} />)}
    {!q && !data?.some((t) => !t.note) && <p className="nav-note">{tr('Nada anotado. Selecione um trecho de código ou crie um TODO avulso; só você os vê.')}</p>}
    {done.length > 0 && <details className="nav-sub-section" open={!!q || undefined}><summary><ChevronRight className="icon chevron" />{tr('Concluídos (')}{done.length})</summary><div>{done.map((t) => <Row key={t.id} t={t} />)}
      {!q && <Button variant="link" className="mx-3 my-1 text-[12px]" run={async () => confirm(tr('Excluir {v0}?', { v0: done.length === 1 ? tr('o TODO concluído') : tr('os {length} TODOs concluídos', { length: done.length }) })) && changeTodos((all) => all.filter((t) => !t.done))}><Trash2 className="icon" />{tr('Excluir concluídos')}</Button>}</div></details>}
    {!q && <Button id="new-todo" variant="link" className="mx-3 mt-1 mb-2 text-[12px]" title={tr('Novo TODO (n)')} onClick={() => newTodo()}><ListPlus className="icon" />{tr('Novo TODO')}</Button>}
  </>;
}

// As da PR aberta primeiro; as outras, recolhidas.
export function NoteList({ q }: { q: string }) {
  const { data = [] } = useTodos(), pr = useApp((s) => s.pr);
  const list = data.filter((t) => t.note && todoText(t).includes(q)), { here = [], away = [] } = Object.groupBy(list, (t) => (t.target && same(t.target, pr) ? 'here' : 'away'));
  const at = ({ code }: Todo) => code?.path ?? '';
  here.sort((a, b) => at(a).localeCompare(at(b)) || (a.code?.start ?? 0) - (b.code?.start ?? 0));
  return <>
    {here.map((t) => <Row key={t.id} t={t} />)}
    {!list.length && !q && <p className="nav-note">{tr('Selecione um trecho de código e escolha "Anotar"; só você vê.')}</p>}
    {away.length > 0 && <details className="nav-sub-section" open={!!q || !pr || undefined}><summary><ChevronRight className="icon chevron" />{pr ? tr('De outras PRs') : tr('Por PR')} ({away.length})</summary><div>{away.map((t) => <Row key={t.id} t={t} />)}</div></details>}
  </>;
}

export function TodoDialog({ todo }: { todo: Partial<Todo> }) {
  const pr = useApp((s) => s.pr);
  const [text, setText] = useState(todo.text ?? ''), [linked, setLinked] = useState(!!todo.target);
  const { code, id, note } = todo, close = () => openDialog(null);
  // sem código, dá para soltar o TODO da PR ou prendê-lo à que está aberta
  const link = todo.target ? { target: todo.target, title: todo.title } : pr ? prOf(pr) : null;
  const save = async () => {
    if (!text.trim()) return document.querySelector<HTMLElement>('#todo-dialog textarea')?.focus();
    const next: Todo = { id: id ?? crypto.randomUUID(), text: text.trim(), done: todo.done ?? false, created: todo.created ?? new Date().toISOString(), ...(linked && link), code, ...(note && { note }) };
    await changeTodos((list) => (id ? list.map((t) => (t.id === id ? next : t)) : [next, ...list]));
    close();
    if (!id) toast(note ? tr('Nota guardada nesta máquina.') : tr('TODO guardado nesta máquina.'));
  };
  return (
    <Dialog id="todo-dialog" title={note ? (id ? tr('Editar nota') : tr('Nova nota')) : id ? tr('Editar TODO') : tr('Novo TODO')} onClose={close}>
      {code && <><p className="muted path">{code.path}:{code.start}{code.end > code.start ? `-${code.end}` : ''}{code.side === 'LEFT' && tr(' (versão antiga)')}</p><pre className="merge-code todo-code">{code.code.split('\n').map((l, i) => <div key={i}><CodeText text={l || ' '} language={languageOf(code.path)} /></div>)}</pre></>}
      <label>{note ? tr('Nota') : tr('O que fazer')}<Textarea rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && save().catch(report)} /><small>{tr('Fica só nesta máquina: não vai para o repositório, para a PR nem para o Claude.')}</small></label>
      {link && !code && <label><input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} />{' '}{tr('Ligar a')}{' '}{link.title}</label>}
      <div className="row end">
        {id && <><Button run={async () => {
          if (!confirm(note ? tr('Excluir esta nota?') : tr('Excluir este TODO?'))) return;
          await changeTodos((list) => list.filter((t) => t.id !== id));
          close();
        }}><Trash2 className="icon" />{tr('Excluir')}</Button>{todo.target && <Button onClick={() => {
          if (text.trim() !== todo.text && !confirm(tr('Sair sem salvar o que você mudou?'))) return;
          close();
          goToTodo(todo as Todo);
        }}><Locate className="icon" />{tr('Ir para')}{' '}{code ? tr('o código') : tr('a PR')}</Button>}<span className="spacer" /></>}
        <Button onClick={close}>{tr('Cancelar')}</Button><Button variant="primary" title="Ctrl+Enter" run={save}>{tr('Salvar')}</Button>
      </div>
    </Dialog>
  );
}
