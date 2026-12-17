import { CircleCheck, CircleX, GitCompareArrows, GitMerge, MessageSquare, Send, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { formatDomains, parseDomains } from '../../../shared/domains.ts';
import type { Draft, Finding, MergeInfo, ReviewEvent } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { findingKey, isCurrent } from '@/lib/diff';
import { errorText, plural } from '@/lib/format';
import { hostName, qc, refreshKnowledge, reloadDiscussion, repoName, useConflicts, useDiscussion, useDomains, useLessons } from '@/lib/queries';
import { dismiss, goTo, openDialog, reload, removeDraft, showTab, updateWork, useApp, useDiff, useReview } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { CommentBody } from './diff/Inline';
import { pendingActions } from './Infra';
import { Settings } from './Settings';
import { FixDialog } from './Fix';
import { TodoDialog } from './Todos';
import { Banner, Rich } from './text';
import { Chip } from './ui/badge';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { Input, Select, Textarea } from './ui/field';

const close = () => openDialog(null);

export function Dialogs() {
  const dialog = useApp((s) => s.dialog);
  switch (dialog?.kind) {
    case 'settings': return <Settings />;
    case 'help': return <Help />;
    case 'review': return <SendReview />;
    case 'domains': return <DomainMap />;
    case 'lessons': return <Lessons />;
    case 'merge': return <Merge />;
    case 'todo': return <TodoDialog todo={dialog.todo} />;
    case 'dismiss': return <Dismiss finding={dialog.finding} />;
    case 'fix': return <FixDialog finding={dialog.finding} />;
  }
}

// ---------- Atalhos ----------
const K = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
const KEYS: [ReactNode, string][] = [
  [<><K>1</K> a <K>9</K></>, 'Análise, Código, Testes, Impacto, Segurança, Infra, Telas (se houver), Conversa, Conflitos (se houver)'],
  [<K>0</K>, 'Responsividade e fluidez (se a PR mexe em interface)'],
  [<K>e</K>, 'Cenários de teste'],
  [<><K>j</K> <K>k</K></>, 'Próximo arquivo, arquivo anterior'],
  [<K>v</K>, 'Marcar o arquivo como visto e ir ao próximo; com um trecho selecionado, marcar só ele'],
  [<><K>Ctrl</K> <K>f</K></>, 'Buscar arquivos, símbolos e texto na PR'],
  [<><K>Enter</K> <K>Shift Enter</K></>, 'Na busca, próxima ocorrência e anterior'],
  [<K>r</K>, 'Enviar revisão (em código local, copiar anotações)'],
  [<K>c</K>, 'Conversar com o Claude sobre a PR'],
  [<K>a</K>, 'Analisar com o Claude'],
  ['Clique', 'Inspecionar um símbolo do código'],
  [<><K>Ctrl</K> clique</>, 'Ir para a definição'],
  ['Selecionar', 'Marcar um trecho como visto, anotar, explicar com o Claude ou guardar num TODO'],
  [<K>Esc</K>, 'Fechar o painel de código'],
  [<K>n</K>, 'Novo TODO, só desta máquina'],
  [<K>t</K>, 'Alternar tema claro e escuro'],
  [<K>b</K>, 'Mostrar ou ocultar o menu'],
  [<K>/</K>, 'Buscar no menu ou colar uma URL'],
  [<><K>Ctrl</K> <K>Enter</K></>, 'Adicionar o comentário à revisão'],
];
const Help = () => (
  <Dialog id="help" title="Atalhos de teclado" onClose={close}>
    <dl className="keys">{KEYS.map(([key, text]) => <div key={text} className="contents"><dt>{key}</dt><dd>{text}</dd></div>)}</dl>
    <div className="row end"><Button variant="primary" onClick={close}>Fechar</Button></div>
  </Dialog>
);

// ---------- Listas editadas como texto ----------
function TextDialog({ id, title, label, note, initial, rows, save }: { id: string; title: string; label: string; note: string; initial: string; rows: number; save: (text: string) => Promise<string> }) {
  const [text, setText] = useState(initial);
  return (
    <Dialog id={id} className="w-[min(720px,92vw)]" title={title} onClose={close}>
      <label>{label}<Textarea rows={rows} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} /><small>{note}</small></label>
      <div className="row end">
        <Button onClick={close}>Cancelar</Button>
        <Button variant="primary" run={async () => {
          toast(await save(text)); // se falhar, a janela continua aberta com o texto
          close();
          refreshKnowledge();
        }}>Salvar</Button>
      </div>
    </Dialog>
  );
}
function DomainMap() {
  const { repo } = useApp((s) => s.pr)!, list = useDomains();
  return list && <TextDialog id="domains-dialog" title={`Mapa de domínios de ${repoName(repo)}`} rows={12} label={'Um por linha, no formato "Nome: pelo que responde"'} initial={formatDomains(list)}
    note="O Claude reutiliza estes nomes nas próximas análises deste repositório e acrescenta os domínios novos que encontrar."
    save={async (text) => {
      await api.setDomains(repo, parseDomains(text));
      return 'Mapa salvo. Ele vale a partir da próxima análise.';
    }} />;
}
function Lessons() {
  const { repo } = useApp((s) => s.pr)!, list = useLessons();
  return list && <TextDialog id="lessons-dialog" title={`O que o Claude aprendeu em ${repoName(repo)}`} rows={12} label="Um por linha" initial={list.join('\n')}
    note="O Claude recebe esta lista em cada análise do repositório e deixa de apontar o que o motivo cobrir. O que ele omitir aparece na análise. Quando passam de 60, os antigos são resumidos pelo Claude e os 20 mais recentes ficam como estão."
    save={async (text) => `${plural((await api.setLessons(repo, text.split('\n'))).length, 'aprendizado salvo', 'aprendizados salvos')}. Valem a partir da próxima análise.`} />;
}

// Dispensar um problema e, se a pessoa quiser, ensinar o motivo ao Claude.
function Dismiss({ finding }: { finding: Finding }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog id="dismiss-dialog" title="Dispensar problema" onClose={close}>
      <p><Rich text={finding.title} /></p>
      <label>Por que não é um problema? (opcional)
        <Textarea rows={3} placeholder="Ex.: o gateway já valida este campo antes de chegar aqui" value={reason} onChange={(e) => setReason(e.target.value)} />
        <small>Com um motivo, o Claude aprende a não repetir este tipo de apontamento no repositório. Dá para editar em "Editar aprendizados".</small>
      </label>
      <div className="row end">
        <Button onClick={close}>Cancelar</Button>
        <Button variant="primary" onClick={() => {
          close();
          dismiss(finding, findingKey(finding), reason.trim());
        }}>Dispensar</Button>
      </div>
    </Dialog>
  );
}

// ---------- Envio da revisão ----------
const RESULTS: [ReviewEvent, ReactNode][] = [
  ['COMMENT', <span><MessageSquare className="icon" />Comentar</span>],
  ['APPROVE', <span className="ok"><CircleCheck className="icon" />Aprovar</span>],
  ['REQUEST_CHANGES', <span className="bad"><CircleX className="icon" />Pedir mudanças</span>],
];
function DraftCard({ d }: { d: Draft }) {
  const diff = useDiff();
  return (
    <div className="card">
      <div className="comment-head">
        <Button variant="link" onClick={() => {
          close();
          goTo(d.path, d.side === 'RIGHT' ? d.line : null);
        }}>{d.path}:{d.line}</Button>
        {!isCurrent(diff, d) && <Chip className="warn">O código mudou</Chip>}<span className="spacer" />
        <IconButton label="Excluir rascunho" onClick={() => removeDraft(d)}><Trash2 className="icon" /></IconButton>
      </div>
      <CommentBody body={d.body} />
    </div>
  );
}
function SendReview() {
  const pr = useApp((s) => s.pr)!, { drafts, body } = useApp((s) => s.work), review = useReview(), diff = useDiff();
  const own = !!useDiscussion().data?.isAuthor;
  const [event, setEvent] = useState<ReviewEvent>('COMMENT'), [error, setError] = useState(''), [sending, setSending] = useState(false);
  const setBody = (text: string) => updateWork((w) => ({ ...w, body: text }));
  async function send() {
    setError('');
    if (drafts.some((d) => !isCurrent(diff, d))) return setError('Há rascunhos em linhas que mudaram. Exclua-os ou refaça-os antes de enviar.');
    setSending(true);
    try {
      const partial = await api.submitReview(pr.id, { event: own ? 'COMMENT' : event, body, comments: drafts });
      if (partial) {
        // o que já foi publicado sai dos rascunhos, para a próxima tentativa não repetir
        await updateWork((w) => ({ ...w, drafts: w.drafts.filter((d) => !drafts.slice(0, partial.sent).includes(d)), body: partial.body ? '' : w.body }), pr);
        setError(`A revisão foi enviada só em parte: ${[partial.sent && plural(partial.sent, 'comentário publicado', 'comentários publicados'), partial.body && 'resumo publicado'].filter(Boolean).join(' e ')}. O que falta continua aqui. ${partial.error}`);
      } else {
        await updateWork((w) => ({ ...w, drafts: w.drafts.filter((d) => !drafts.includes(d)), body: '' }), pr);
        close();
        toast(`Revisão enviada ao ${hostName(pr.repo)}.`);
      }
      await reloadDiscussion();
    } catch (e) {
      setError(errorText(e)); // os rascunhos continuam salvos
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog id="review-dialog" className="w-[min(720px,92vw)]" title={`Enviar revisão ao ${hostName(pr.repo)}`} onClose={close}>
      <form id="review-form" onSubmit={(e) => {
        e.preventDefault();
        send().catch(report);
      }}>
        <label>Resumo
          <Textarea name="body" rows={5} placeholder="Opcional ao comentar ou aprovar. Aceita Markdown." value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        {review && <Button id="use-summary" variant="link" onClick={() => setBody([body.trim(), review.summary].filter(Boolean).join('\n\n'))}><Sparkles className="icon" />Inserir o resumo da análise</Button>}
        <fieldset>
          <legend>Resultado</legend>
          {RESULTS.map(([value, label]) => <label key={value}><input type="radio" name="event" value={value} disabled={own && value !== 'COMMENT'} checked={(own ? 'COMMENT' : event) === value} onChange={() => setEvent(value)} />{label}</label>)}
          {own && <small>Na sua própria PR, só dá para comentar.</small>}
        </fieldset>
        <h3>Comentários que serão publicados</h3>
        <div id="review-drafts" className="cards">
          {drafts.length ? drafts.map((d, i) => <DraftCard key={`${d.path}${d.side}${d.line}${i}`} d={d} />) : <p className="muted">Nenhum comentário de linha. Para criar, passe o mouse sobre uma linha do diff e clique no balão.</p>}
        </div>
        {error && <p id="review-error" className="error" role="alert">{error}</p>}
        <div className="row end">
          <Button onClick={close}>Cancelar</Button>
          <Button id="review-send" type="submit" variant="primary" disabled={sending}><Send className="icon" />Enviar revisão</Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- Merge, com o que ainda está pendente à vista ----------
const METHOD: Record<string, string> = { merge: 'Criar um commit de merge', squash: 'Juntar tudo em um commit (squash)', rebase: 'Reaplicar os commits (rebase)',
  merge_commit: 'Criar um commit de merge', fast_forward: 'Avançar a branch, sem commit de merge (fast-forward)', squash_fast_forward: 'Juntar tudo em um commit, só se der para avançar (squash, fast-forward)', rebase_fast_forward: 'Reaplicar os commits e avançar (rebase, fast-forward)', rebase_merge: 'Reaplicar os commits e criar um commit de merge (rebase, merge)' };
const NO_MESSAGE = ['rebase', 'fast_forward', 'rebase_fast_forward']; // não criam commit novo
const STATE: Record<string, string> = { BLOCKED: 'As regras do repositório ainda não foram atendidas, como aprovações ou checks obrigatórios.', BEHIND: 'A branch está atrás da de destino.', UNSTABLE: 'Há checks falhando ou em andamento.', DIRTY: 'Há conflitos com a branch de destino.' };

export const MERGE_INFO = ['mergeInfo'];
function Merge() {
  const info = qc.getQueryData<MergeInfo>(MERGE_INFO)!; // o botão Mesclar consulta antes de abrir a janela
  const pr = useApp((s) => s.pr)!, work = useApp((s) => s.work), stale = useApp((s) => s.saved?.stale), review = useReview();
  const { data: discussion } = useDiscussion(), { plan } = useConflicts();
  const [method, setMethod] = useState(info.method ?? info.methods[0] ?? ''), [title, setTitle] = useState(''), [message, setMessage] = useState('');
  const [error, setError] = useState(''), [sending, setSending] = useState(false);
  const open = discussion?.threads.filter((t) => !t.resolved).length ?? 0;
  const serious = (review?.findings ?? []).filter((f) => ['high', 'critical'].includes(f.severity) && !work.dismissed.includes(findingKey(f))).length;
  const warnings = info.blocked ? [] : [
    info.state && STATE[info.state],
    ...(info.notes ?? []),
    info.decision === 'CHANGES_REQUESTED' && 'Alguém pediu mudanças e ainda não aprovou.',
    open && `${plural(open, 'conversa aberta', 'conversas abertas')} no código.`,
    work.drafts.length && `${plural(work.drafts.length, 'comentário seu ainda não foi enviado', 'comentários seus ainda não foram enviados')}.`,
    serious && `${plural(serious, 'problema grave apontado pelo Claude', 'problemas graves apontados pelo Claude')} sem tratamento.`,
    stale && 'A análise do Claude é anterior aos últimos commits.',
    ...pendingActions(review).map((i) => `Fora do código: ${i.action}`),
  ].filter((w): w is string => !!w);
  async function send() {
    setError('');
    setSending(true);
    try {
      const { queued } = await api.merge(pr.id, { method, title, message });
      close();
      toast(queued ? `O ${hostName(pr.repo)} aceitou o merge da PR #${pr.number}, mas ainda não terminou. Recarregue daqui a pouco para conferir.` : `PR #${pr.number} mesclada em ${pr.base}.`);
      if (pr === useApp.getState().pr) reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog id="merge-dialog" title={`Mesclar a PR #${pr.number} em ${pr.base}`} onClose={close}>
      <form onSubmit={(e) => {
        e.preventDefault();
        send();
      }}>
        {info.blocked && <Banner text icon={CircleX}>{info.blocked}</Banner>}
        {warnings.length > 0 && <Banner icon={TriangleAlert}><strong>Antes de mesclar, confira:</strong><ul>{warnings.map((w) => <li key={w}><Rich text={w} /></li>)}</ul></Banner>}
        {!info.blocked && <div className="mt-4">
          <label>Método <Select name="method" className="my-1 block w-full" value={method} onChange={(e) => setMethod(e.target.value)}>{info.methods.map((m) => <option key={m} value={m}>{METHOD[m] ?? m}</option>)}</Select></label>
          {!NO_MESSAGE.includes(method) && <>
            <label>Título do commit <Input name="title" className="my-1 block w-full" placeholder="Em branco, vale o padrão do repositório" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>Mensagem <Textarea name="message" rows={3} placeholder="Só é usada se houver um título" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
          </>}
          <p className="muted">O merge vai para o {hostName(pr.repo)} na hora e não pode ser desfeito por aqui. A branch não é apagada.</p>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          {plan && <Button onClick={() => {
            close();
            showTab('conflicts');
          }}><GitCompareArrows className="icon" />Resolver conflitos</Button>}
          <Button onClick={close}>Cancelar</Button>
          {!info.blocked && <Button id="merge-send" type="submit" variant="primary" disabled={sending}><GitMerge className="icon" />Mesclar</Button>}
        </div>
      </form>
    </Dialog>
  );
}
