// Corrigir um apontamento com o Claude: a proposta aparece como diff, e só vai para a PR quando a pessoa envia.
import { Copy, LoaderCircle, MessageCircleQuestionMark, Send, Square, WandSparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Finding, FixProposal } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, stepText } from '@/lib/format';
import { exploreNow, hostName, modelNow } from '@/lib/queries';
import { openChat, openDialog, useApp } from '@/lib/store';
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
  return <Button title={tr('O Claude propõe a correção; você vê o diff antes de qualquer coisa ir para a PR')} onClick={() => openDialog({ kind: 'fix', finding: f })}><WandSparkles className="icon" />{tr('Corrigir com o Claude')}</Button>;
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

export function FixDialog({ finding }: { finding: Finding }) {
  const pr = useApp((s) => s.pr)!;
  const [fix, setFix] = useState<FixProposal | null>(null), [error, setError] = useState(''), [step, setStep] = useState<{ tool: string; on: string } | null>(null);
  const [message, setMessage] = useState(''), [round, setRound] = useState(0);
  useEffect(() => api.on('fixProgress', setStep), []);
  useEffect(() => {
    let live = true;
    setFix(null);
    setError('');
    setStep(null);
    api.fixFinding(pr.id, finding, modelNow(), exploreNow()).then((r) => {
      if (!live) return;
      setFix(r);
      setMessage(r.message);
    }, (e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [pr.id, finding, round]);
  return (
    <Dialog id="fix-dialog" className="w-[min(900px,94vw)]" title={tr('Corrigir com o Claude')} onClose={close}>
      <p><strong><Rich text={finding.title} /></strong> <span className="muted path">{finding.file}{finding.line ? `:${finding.line}` : ''}</span></p>
      {!fix && !error && <p className="row" role="status"><LoaderCircle className="icon spin" /><span>{tr('O Claude está preparando a correção')}{step ? `: ${stepText(step)}` : '…'}</span><Button size="sm" onClick={() => api.cancelFix()}><Square className="icon" />{tr('Interromper')}</Button></p>}
      {error && <><p className="error">{error}</p><div className="row end"><Button onClick={close}>{tr('Fechar')}</Button>{error !== 'Cancelado.' && <Button variant="primary" onClick={() => setRound(round + 1)}>{tr('Tentar de novo')}</Button>}</div></>}
      {fix && !fix.possible && <><p><Rich text={fix.summary} /></p><p className="muted">{tr('O Claude não propôs mudança. Você pode tentar de novo ou corrigir à mão.')}</p><div className="row end"><Button onClick={close}>{tr('Fechar')}</Button><Button onClick={() => setRound(round + 1)}>{tr('Tentar de novo')}</Button></div></>}
      {fix?.possible && <>
        <p><Rich text={fix.summary} /></p>
        <Patch text={fix.patch} />
        <label>{tr('Mensagem do commit')}<Textarea rows={3} className="font-mono text-[13px]" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <p className="muted">{fix.canPush ? tr('O commit vai para a branch {branch} no {hostName}, sobre a versão que o Claude leu. Se alguém tiver enviado commits depois, nada é enviado. Seu clone não muda.', { branch: fix.branch, hostName: hostName(pr.repo) }) : tr('Código local: copie o patch e aplique com git apply. Seu clone não muda.')}</p>
        <div className="row end">
          <Button onClick={close}>{tr('Cancelar')}</Button>
          <Button onClick={() => setRound(round + 1)}>{tr('Pedir outra')}</Button>
          <Button run={async () => {
            await navigator.clipboard.writeText(fix.patch);
            toast(tr('Patch copiado. Aplique com git apply.'));
          }}><Copy className="icon" />{tr('Copiar patch')}</Button>
          {fix.canPush && <Button variant="primary" disabled={!message.trim()} run={async () => {
            if (!confirm(tr('Enviar este commit para a branch {branch} no {hostName}?\n\n{v2}', { branch: fix.branch, hostName: hostName(pr.repo), v2: message.trim() }))) return;
            const { sha } = await api.pushFix(pr.id, fix.key, message);
            openDialog(null);
            useApp.setState({ newCommits: true });
            toast(tr('Correção enviada ({v0}). Recarregue a PR para vê-la.', { v0: sha.slice(0, 7) }));
          }}><Send className="icon" />{tr('Enviar para a PR')}</Button>}
        </div>
      </>}
    </Dialog>
  );
}
