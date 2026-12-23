// Corrigir com o Claude, um apontamento ou todos: a proposta aparece como diff, e só vai para a PR quando a pessoa envia ou pede para enviar ao terminar.
import { CircleCheck, CircleX, Copy, LoaderCircle, MessageCircleQuestionMark, Send, Square, WandSparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Finding, FixProposal } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { findingKey } from '@/lib/diff';
import { errorText, stepText } from '@/lib/format';
import { exploreNow, hostName, modelNow } from '@/lib/queries';
import { openChat, openDialog, useApp, useFindings } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Rich } from './text';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { Textarea } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const close = () => {
  api.cancelFix();
  openDialog(null);
};
const LINE = (l: string) => (l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'meta' : l.startsWith('@@') ? 'hunk-line' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '');
export const Patch = ({ text }: { text: string }) => <pre className="fix-patch">{text.replace(/\n$/, '').split('\n').map((l, i) => <div key={i} className={LINE(l)}>{l || ' '}</div>)}</pre>;

export const FixButton = ({ f }: { f: Finding }) => {
  const pr = useApp((s) => s.pr);
  if (!pr || pr.unavailable) return null;
  return <Button title={tr('O Claude propõe a correção; você vê o diff antes de qualquer coisa ir para a PR')} onClick={() => openDialog({ kind: 'fix', findings: [f] })}><WandSparkles className="icon" />{tr('Corrigir com o Claude')}</Button>;
};

// Todos os apontamentos em aberto da PR, inclusive os das outras abas e os das análises em grupo; os dispensados ficam de fora.
export const FixAllButton = () => {
  const pr = useApp((s) => s.pr), dismissed = useApp((s) => s.work.dismissed), running = useApp((s) => s.running);
  const findings = useFindings().filter((f) => !dismissed.includes(findingKey(f)));
  if (!pr || pr.unavailable || !findings.length) return null;
  return <Button id="fix-all" disabled={!!running} title={tr('O Claude corrige todos os problemas não dispensados, de todas as abas, num commit só')} onClick={() => openDialog({ kind: 'fix', findings })}><WandSparkles className="icon" />{tr('Resolver tudo com o Claude')} ({findings.length})</Button>;
};

// Abre a conversa com a pergunta já começada pelo apontamento; o Claude recebe a análise, então o título e o lugar bastam para ele saber qual é.
export const TalkButton = ({ f }: { f: Finding }) => {
  const pr = useApp((s) => s.pr);
  if (!pr || pr.unavailable) return null;
  const talk = () => {
    const where = f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : '';
    useApp.setState((s) => ({ question: tr('Sobre o apontamento "{title}"{where}: ', { title: f.title, where }) + s.question }));
    openChat();
    setTimeout(() => document.getElementById('chat-input')?.focus());
  };
  return <Button title={tr('Abre a conversa com o Claude sobre este apontamento')} onClick={talk}><MessageCircleQuestionMark className="icon" />{tr('Conversar')}</Button>;
};

export function FixDialog({ findings }: { findings: Finding[] }) {
  const pr = useApp((s) => s.pr)!, many = findings.length > 1;
  const [fix, setFix] = useState<FixProposal | null>(null), [error, setError] = useState(''), [step, setStep] = useState<{ tool: string; on: string } | null>(null);
  const [message, setMessage] = useState(''), [round, setRound] = useState(0), [sent, setSent] = useState('');
  const auto = useRef(false);
  const push = async (f: FixProposal, text: string) => {
    const { sha } = await api.pushFix(pr.id, f.key, text);
    useApp.setState({ newCommits: true });
    toast(tr('Correção enviada ({v0}). Recarregue a PR para vê-la.', { v0: sha.slice(0, 7) }));
    return sha;
  };
  useEffect(() => api.on('fixProgress', setStep), []);
  useEffect(() => {
    let live = true;
    setFix(null);
    setError('');
    setStep(null);
    api.fixFindings(pr.id, findings, modelNow(), exploreNow()).then((r) => {
      if (!live) return;
      setFix(r);
      setMessage(r.message);
      // Se o envio falhar, a proposta continua na tela para enviar à mão ou copiar.
      if (auto.current && r.patch && r.canPush) push(r, r.message).then((sha) => live && setSent(sha), (e) => toast(errorText(e), true));
    }, (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [pr.id, findings, round]);
  const again = () => {
    auto.current = false;
    setRound(round + 1);
  };
  return (
    <Dialog id="fix-dialog" className="w-[min(900px,94vw)]" title={many ? tr('Resolver tudo com o Claude') : tr('Corrigir com o Claude')} onClose={close}>
      {many && fix && <p><strong>{tr('{done} de {total} apontamentos resolvidos', { done: fix.results.filter((r) => r.possible).length, total: findings.length })}</strong></p>}
      <ul className="fix-list">{findings.map((f, i) => {
        const r = fix?.results[i];
        return <li key={i}>
          {r && (r.possible ? <CircleCheck className="icon ok" aria-label={tr('Resolvido')} /> : <CircleX className="icon" aria-label={tr('Não resolvido')} />)}
          <div><strong><Rich text={f.title} /></strong> <span className="muted path">{f.file}{f.line ? `:${f.line}` : ''}</span>{r && <p><Rich text={r.summary} /></p>}</div>
        </li>;
      })}</ul>
      {!fix && !error && <>
        <p className="row" role="status"><LoaderCircle className="icon spin" /><span>{tr('O Claude está preparando a correção')}{step ? `: ${stepText(step)}` : '…'}</span><Button size="sm" onClick={() => api.cancelFix()}><Square className="icon" />{tr('Interromper')}</Button></p>
        {many && !pr.local && <label><input id="fix-auto" type="checkbox" key={round} onChange={(e) => void (auto.current = e.target.checked)} />{' '}{tr('Enviar para a PR assim que terminar, sem me mostrar o diff antes')}</label>}
      </>}
      {error && <><p className="error">{error}</p><div className="row end"><Button onClick={close}>{tr('Fechar')}</Button>{error !== 'Cancelado.' && <Button variant="primary" onClick={again}>{tr('Tentar de novo')}</Button>}</div></>}
      {fix && !fix.patch && <><p className="muted">{tr('O Claude não propôs mudança. Você pode tentar de novo ou corrigir à mão.')}</p><div className="row end"><Button onClick={close}>{tr('Fechar')}</Button><Button onClick={again}>{tr('Tentar de novo')}</Button></div></>}
      {fix?.patch && <Patch text={fix.patch} />}
      {fix?.patch && sent && <><p>{tr('Correção enviada ({v0}). Recarregue a PR para vê-la.', { v0: sent.slice(0, 7) })}</p><div className="row end"><Button onClick={close}>{tr('Fechar')}</Button></div></>}
      {fix?.patch && !sent && <>
        <label>{tr('Mensagem do commit')}<Textarea rows={many ? 6 : 3} className="font-mono text-[13px]" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <p className="muted">{fix.canPush ? tr('O commit vai para a branch {branch} no {hostName}, sobre a versão que o Claude leu. Se alguém tiver enviado commits depois, nada é enviado. Seu clone não muda.', { branch: fix.branch, hostName: hostName(pr.repo) }) : tr('Código local: copie o patch e aplique com git apply. Seu clone não muda.')}</p>
        <div className="row end">
          <Button onClick={close}>{tr('Cancelar')}</Button>
          <Button onClick={again}>{tr('Pedir outra')}</Button>
          <Button run={async () => {
            await navigator.clipboard.writeText(fix.patch);
            toast(tr('Patch copiado. Aplique com git apply.'));
          }}><Copy className="icon" />{tr('Copiar patch')}</Button>
          {fix.canPush && <Button variant="primary" disabled={!message.trim()} run={async () => {
            if (!confirm(tr('Enviar este commit para a branch {branch} no {hostName}?\n\n{v2}', { branch: fix.branch, hostName: hostName(pr.repo), v2: message.trim() }))) return;
            await push(fix, message);
            openDialog(null);
          }}><Send className="icon" />{tr('Enviar para a PR')}</Button>}
        </div>
      </>}
    </Dialog>
  );
}
