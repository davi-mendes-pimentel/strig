// Corrigir um apontamento com o Claude: a proposta aparece como diff, e só vai para a PR quando a pessoa envia.
import { Copy, LoaderCircle, Send, Square, WandSparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Finding, FixProposal } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, stepText } from '@/lib/format';
import { exploreNow, hostName, modelNow } from '@/lib/queries';
import { openDialog, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Rich } from './text';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { Textarea } from './ui/field';

const close = () => {
  api.cancelFix();
  openDialog(null);
};
const LINE = (l: string) => (l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'meta' : l.startsWith('@@') ? 'hunk-line' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '');
export const Patch = ({ text }: { text: string }) => <pre className="fix-patch">{text.replace(/\n$/, '').split('\n').map((l, i) => <div key={i} className={LINE(l)}>{l || ' '}</div>)}</pre>;

export const FixButton = ({ f }: { f: Finding }) => {
  const pr = useApp((s) => s.pr);
  if (!pr || pr.unavailable) return null;
  return <Button title="O Claude propõe a correção; você vê o diff antes de qualquer coisa ir para a PR" onClick={() => openDialog({ kind: 'fix', finding: f })}><WandSparkles className="icon" />Corrigir com o Claude</Button>;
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
    <Dialog id="fix-dialog" className="w-[min(900px,94vw)]" title="Corrigir com o Claude" onClose={close}>
      <p><strong><Rich text={finding.title} /></strong> <span className="muted path">{finding.file}{finding.line ? `:${finding.line}` : ''}</span></p>
      {!fix && !error && <p className="row" role="status"><LoaderCircle className="icon spin" /><span>O Claude está preparando a correção{step ? `: ${stepText(step)}` : '…'}</span><Button size="sm" onClick={() => api.cancelFix()}><Square className="icon" />Interromper</Button></p>}
      {error && <><p className="error">{error}</p><div className="row end"><Button onClick={close}>Fechar</Button>{error !== 'Cancelado.' && <Button variant="primary" onClick={() => setRound(round + 1)}>Tentar de novo</Button>}</div></>}
      {fix && !fix.possible && <><p><Rich text={fix.summary} /></p><p className="muted">O Claude não propôs mudança. Você pode tentar de novo ou corrigir à mão.</p><div className="row end"><Button onClick={close}>Fechar</Button><Button onClick={() => setRound(round + 1)}>Tentar de novo</Button></div></>}
      {fix?.possible && <>
        <p><Rich text={fix.summary} /></p>
        <Patch text={fix.patch} />
        <label>Mensagem do commit<Textarea rows={3} className="font-mono text-[13px]" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <p className="muted">{fix.canPush ? `O commit vai para a branch ${fix.branch} no ${hostName(pr.repo)}, sobre a versão que o Claude leu. Se alguém tiver enviado commits depois, nada é enviado. Seu clone não muda.` : 'Código local: copie o patch e aplique com git apply. Seu clone não muda.'}</p>
        <div className="row end">
          <Button onClick={close}>Cancelar</Button>
          <Button onClick={() => setRound(round + 1)}>Pedir outra</Button>
          <Button run={async () => {
            await navigator.clipboard.writeText(fix.patch);
            toast('Patch copiado. Aplique com git apply.');
          }}><Copy className="icon" />Copiar patch</Button>
          {fix.canPush && <Button variant="primary" disabled={!message.trim()} run={async () => {
            if (!confirm(`Enviar este commit para a branch ${fix.branch} no ${hostName(pr.repo)}?\n\n${message.trim()}`)) return;
            const { sha } = await api.pushFix(pr.id, fix.key, message);
            openDialog(null);
            useApp.setState({ newCommits: true });
            toast(`Correção enviada (${sha.slice(0, 7)}). Recarregue a PR para vê-la.`);
          }}><Send className="icon" />Enviar para a PR</Button>}
        </div>
      </>}
    </Dialog>
  );
}
