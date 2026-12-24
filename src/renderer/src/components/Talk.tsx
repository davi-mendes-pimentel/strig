// Aba Conversa: descrição, comentários e revisões da PR.
import { CircleAlert, CircleCheck, CircleX, Clock, GitBranch, Laptop, type LucideIcon, MessageSquare, Send, UserRound, X } from 'lucide-react';
import { useState } from 'react';
import type { Comment } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, errorText, plural } from '@/lib/format';
import { connectedTo, hostName, reloadDiscussion, useDiscussion, useSettings } from '@/lib/queries';
import { goTo, push, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Empty, RemoteHtml } from './text';
import { Chip } from './ui/badge';
import { Button } from './ui/button';
import { Textarea } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

type Spec = [LucideIcon, string, string];
const CHECKS: Record<string, Spec> = { SUCCESS: [CircleCheck, 'ok', tr('Checks passaram')], FAILURE: [CircleX, 'bad', tr('Checks falharam')], ERROR: [CircleX, 'bad', tr('Checks com erro')], PENDING: [Clock, 'warn', tr('Checks em andamento')], EXPECTED: [Clock, 'warn', tr('Checks aguardando')] };
const DECISION: Record<string, Spec> = { APPROVED: [CircleCheck, 'ok', tr('Aprovada')], CHANGES_REQUESTED: [CircleX, 'bad', tr('Mudanças pedidas')], REVIEW_REQUIRED: [Clock, 'warn', tr('Revisão pendente')] };
const REVIEWED: Record<string, Spec> = { APPROVED: [CircleCheck, 'ok', tr('aprovou')], CHANGES_REQUESTED: [CircleX, 'bad', tr('pediu mudanças')], DISMISSED: [X, 'muted', tr('teve a revisão dispensada')], COMMENTED: [MessageSquare, 'muted', tr('revisou')] };

// Estado dos checks e da revisão, no cabeçalho da PR.
export function Chips() {
  const { data: d } = useDiscussion();
  const [CheckIcon, checkClass, checkText] = CHECKS[d?.checks ?? ''] ?? [];
  const [Icon, cls, text] = DECISION[d?.decision ?? ''] ?? [];
  return (
    <span id="pr-chips" className="chips">
      {CheckIcon && <button className={`chip ${checkClass}`} title={tr('Ver os checks e os logs')} onClick={() => push({ kind: 'checks' })}><CheckIcon className="icon" />{checkText}</button>}
      {Icon && <Chip className={cls}><Icon className="icon" />{text}</Chip>}
    </span>
  );
}

function Entry(c: Comment) {
  const [Icon, cls, verb] = REVIEWED[c.state ?? ''] ?? [MessageSquare, 'muted', tr('comentou')];
  return <article className="card"><div className="comment-head"><Icon className={`icon ${cls}`} /><strong>{c.author}</strong><span className="muted">{verb} {ago(c.date)}</span></div>{c.html && <RemoteHtml html={c.html} />}</article>;
}

export function Talk() {
  const pr = useApp((s) => s.pr)!, settings = useSettings();
  const { data: d, error } = useDiscussion();
  const [text, setText] = useState('');
  const host = hostName(pr.repo);
  if (pr.local) return <Empty icon={Laptop} text={tr('Este código só existe na sua máquina. Comente nas linhas do diff para guardar anotações; o botão "Copiar anotações" as reúne em texto.')} />;
  if (!pr.number) return <Empty icon={GitBranch} text={tr('Esta branch ainda não tem PR. Você pode ler o diff e analisar com o Claude; para comentar, abra a PR no {host}.', { host })} />;
  if (pr.unavailable) return <Empty icon={CircleAlert} text={tr('Comentários indisponíveis agora.')} />;
  if (settings && !connectedTo(settings, pr.repo)) return <Empty icon={CircleAlert} text={tr('Informe o token do {host} em Configurações para ver e escrever comentários.', { host })} />;
  if (error) return <Empty icon={CircleAlert} text={tr('Não foi possível carregar os comentários: {errorText}', { errorText: errorText(error) })} />;
  if (!d) return <Empty icon={Clock} text={tr('Carregando comentários…')} />;
  const open = d.threads.filter((t) => !t.resolved);
  return (
    <div id="conversation" className="cards">
      <article className="card"><div className="comment-head"><UserRound className="icon" /><strong>{pr.author}</strong><span className="muted">{tr('abriu')}{' '}{ago(d.created)}</span></div>{d.html ? <RemoteHtml html={d.html} /> : <p className="muted">{tr('Sem descrição.')}</p>}</article>
      {d.hidden > 0 && <p className="muted">{plural(d.hidden, tr('item mais antigo só aparece'), tr('itens mais antigos só aparecem'))}{' '}{tr('no')}{' '}{host}.</p>}
      {d.timeline.map((c) => <Entry key={c.id} {...c} />)}
      {open.length > 0 && <section><h2>{tr('Conversas abertas no código (')}{open.length})</h2><div className="cards">{open.map((t) => (
        <button key={t.id} className="card thread-card" onClick={() => goTo(t.path, t.side === 'RIGHT' ? t.line : null)}><MessageSquare className="icon" /><span><strong>{t.path}{t.line ? `:${t.line}` : ''}</strong><span className="muted">{t.comments[0]?.author ?? ''} · {plural(t.comments.length, tr('comentário'), tr('comentários'))}</span></span></button>
      ))}</div></section>}
      <section className="card">
        <Textarea id="talk-input" rows={4} placeholder={tr('Comentar na PR. Aceita Markdown.')} aria-label={tr('Comentar na PR')} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row end"><Button variant="primary" run={async () => {
          await api.comment(pr.id, text);
          setText('');
          toast(tr('Comentário publicado no {host}.', { host }));
          await reloadDiscussion();
        }}><Send className="icon" />{tr('Comentar')}</Button></div>
      </section>
    </div>
  );
}
