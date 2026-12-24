// Conversa com o Claude sobre a PR. Fica no estado dela: continua lá ao reabrir. O trecho em discussão vai junto com a pergunta.
import { LoaderCircle, MessageSquarePlus, Send } from 'lucide-react';
import { linesAt } from '../../../../shared/patch.ts';
import { useEffect, useRef, useState } from 'react';
import type { Turn } from '../../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, stepText } from '@/lib/format';
import { exploreNow, modelNow } from '@/lib/queries';
import { closePanel, diffOf, goToFile, openComposer, patchPanel, updateWork, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Prose } from '../text';
import { Button } from '../ui/button';
import { Textarea } from '../ui/field';
import { type Of, Refs, UsageNote } from './Panel';
import { tr } from '../../../../shared/i18n.ts';

const IDEAS = [tr('O que pode quebrar em produção?'), tr('Que casos de borda não foram tratados?'), tr('Há um jeito mais simples de fazer isso?'), tr('O que devo perguntar ao autor?')];
const NONE: Turn[] = [];
const setQuestion = (question: string) => useApp.setState({ question });

// O Claude escreve o comentário e escolhe as linhas; o app confere se elas estão no diff da PR. Nada é publicado: vira rascunho, ou entra no resumo da revisão.
async function placeComment(r: { body: string; file: string; start: number | null; line: number | null }) {
  const diff = diffOf(useApp.getState()), file = diff.files.find((f) => f.path === r.file), hunks = diff.prHunks[r.file] ?? [];
  const line = r.line ?? 0, start = r.start && r.start <= line ? r.start : line;
  const at = !file || !(line > 0) ? 0 : linesAt(hunks, 'RIGHT', start, line) ? start : linesAt(hunks, 'RIGHT', line, line) ? line : 0;
  if (file && at) {
    openComposer(file, { side: 'RIGHT', start: at, line }, r.body);
    closePanel(); // a conversa continua salva; "Perguntar" a reabre
    return goToFile(file, line);
  }
  const where = r.file ? `\`${r.file}${r.line ? `:${r.line}` : ''}\`: ` : '';
  updateWork((w) => ({ ...w, body: [w.body, where + r.body].filter(Boolean).join('\n\n') }));
  toast(useApp.getState().pr?.local ? tr('Comentário incluído nas suas anotações.') : tr('Comentário incluído no resumo da sua revisão, porque não é sobre linhas do diff.'));
}

export function Chat({ entry }: { entry: Of<'chat'> }) {
  const pr = useApp((s) => s.pr)!, log = useApp((s) => s.work.chat) ?? NONE, question = useApp((s) => s.question), step = useApp((s) => s.panelStep);
  const [waiting, setWaiting] = useState<string | null>(null), [writing, setWriting] = useState(false);
  const turns = useRef<HTMLDivElement>(null), { quote } = entry;
  useEffect(() => void turns.current?.lastElementChild?.scrollIntoView({ block: waiting ? 'nearest' : 'start' }), [log, waiting]);

  async function comment() {
    if (waiting || writing || !log.length) return;
    setWriting(true);
    try {
      await placeComment(await api.chatComment(pr.id, log, modelNow()));
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      setWriting(false);
    }
  }
  async function ask(text: string) {
    if (waiting || writing) return;
    if (!text.trim()) return document.getElementById('chat-input')?.focus();
    const turn = { question: text.trim(), ...(quote && { about: quote }) };
    setWaiting(turn.question);
    useApp.setState({ question: '', panelStep: null });
    try {
      const r = await api.chat(pr.id, [...log, turn], modelNow(), exploreNow());
      updateWork((w) => ({ ...w, chat: [...(w.chat ?? []), { ...turn, answer: r.answer, refs: r.refs, usage: r.usage }].slice(-30) }), pr);
      patchPanel(entry.id, { quote: null });
    } catch (e) {
      toast(errorText(e), true);
      if (pr === useApp.getState().pr && !useApp.getState().question) setQuestion(turn.question); // a pergunta volta para o campo
    } finally {
      setWaiting(null);
    }
  }
  return (
    <div className="pad explain chat">
      <div className="turns" ref={turns}>
        {log.map((t, i) => (
          <article key={i}><div className="question">{t.about && <div className="path muted">{t.about.path}:{t.about.start}</div>}<p className="plain">{t.question}</p></div>
            <div className="answer"><Prose text={t.answer} /><Refs list={t.refs} /><UsageNote u={t.usage} /></div></article>
        ))}
        {!log.length && !waiting && <>
          <p className="muted">{tr('O Claude recebe o diff, a análise e esta conversa. Cada pergunta envia tudo de novo e gasta do limite do seu plano.')}</p>
          <div className="row">{IDEAS.map((q) => <Button key={q} onClick={() => ask(q)}>{q}</Button>)}</div>
        </>}
        {writing && <div className="row"><LoaderCircle className="icon spin" /><p className="muted" role="status">{tr('O Claude está escrevendo o comentário…')}</p></div>}
        {waiting && <article><div className="question"><p className="plain">{waiting}</p></div><div className="row"><LoaderCircle className="icon spin" /><p className="muted" role="status">{tr('O Claude está')}{' '}{step ? stepText(step) : 'pensando…'}</p></div></article>}
      </div>
      <div className="ask">
        {quote && <div className="quote"><div className="comment-head"><span className="path">{quote.path}:{quote.start}{quote.end > quote.start ? ` a ${quote.end}` : ''}</span><span className="spacer" /><Button variant="link" onClick={() => patchPanel(entry.id, { quote: null })}>{tr('Tirar')}</Button></div><pre>{quote.code.split('\n').slice(0, 6).join('\n')}</pre></div>}
        <Textarea id="chat-input" autoFocus rows={3} placeholder={tr('Pergunte sobre a PR. Ctrl+Enter envia.')} aria-label={tr('Pergunta')} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ask(question)} />
        <div className="row"><Button variant="primary" disabled={!!waiting || writing} onClick={() => ask(question)}><Send className="icon" />{tr('Perguntar')}</Button>
          {(pr.number || pr.local) && log.length > 0 && <Button disabled={!!waiting || writing} title={tr('O Claude resume a conversa num comentário seu, que abre como rascunho para você editar')} onClick={comment}><MessageSquarePlus className="icon" />{tr('Gerar comentário')}</Button>}
          <Button onClick={() => log.length && !waiting && confirm(tr('Apagar esta conversa?')) && updateWork((w) => ({ ...w, chat: [] }))}>{tr('Limpar conversa')}</Button></div>
      </div>
    </div>
  );
}
