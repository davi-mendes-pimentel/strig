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
import { RelatedDialog } from './Related';
import { tr } from '../../../shared/i18n.ts';

const close = () => openDialog(null);

export function Dialogs() {
  const dialog = useApp((s) => s.dialog);
  switch (dialog?.kind) {
    case 'settings': return <Settings />;
    case 'related': return <RelatedDialog />;
    case 'help': return <Help />;
    case 'review': return <SendReview />;
    case 'domains': return <DomainMap />;
    case 'lessons': return <Lessons />;
    case 'merge': return <Merge />;
    case 'todo': return <TodoDialog todo={dialog.todo} />;
    case 'dismiss': return <Dismiss finding={dialog.finding} />;
    case 'fix': return <FixDialog findings={dialog.findings} />;
  }
}

// ---------- Atalhos ----------
const K = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
const KEYS: [ReactNode, string][] = [
  [<><K>1</K> a <K>9</K></>, tr('Análise, Código, Testes, Impacto, Segurança, Infra, Telas (se houver), Conversa, Conflitos (se houver)')],
  [<K>0</K>, tr('Responsividade e fluidez (se a PR mexe em interface)')],
  [<K>e</K>, tr('Cenários de teste')],
  [<><K>j</K> <K>k</K></>, tr('Próximo arquivo, arquivo anterior')],
  [<K>v</K>, tr('Marcar o arquivo como visto e ir ao próximo; com um trecho selecionado, marcar só ele')],
  [<><K>{tr('Ctrl')}</K> <K>f</K></>, tr('Buscar arquivos, símbolos e texto na PR')],
  [<><K>{tr('Enter')}</K> <K>{tr('Shift Enter')}</K></>, tr('Na busca, próxima ocorrência e anterior')],
  [<K>r</K>, tr('Enviar revisão (em código local, copiar anotações)')],
  [<K>c</K>, tr('Conversar com o Claude sobre a PR')],
  [<K>a</K>, tr('Analisar com o Claude')],
  [tr('Clique'), tr('Inspecionar um símbolo do código')],
  [<><K>{tr('Ctrl')}</K>{' '}{tr('clique')}</>, tr('Ir para a definição')],
  [tr('Selecionar'), tr('Marcar um trecho como visto, anotar, explicar com o Claude ou guardar num TODO')],
  [<K>{tr('Esc')}</K>, tr('Fechar o painel de código')],
  [<K>n</K>, tr('Novo TODO, só desta máquina')],
  [<K>t</K>, tr('Alternar tema claro e escuro')],
  [<K>b</K>, tr('Mostrar ou ocultar o menu')],
  [<K>/</K>, tr('Buscar no menu ou colar uma URL')],
  [<><K>{tr('Ctrl')}</K> <K>{tr('Enter')}</K></>, tr('Adicionar o comentário à revisão')],
];
const Help = () => (
  <Dialog id="help" title={tr('Atalhos de teclado')} onClose={close}>
    <dl className="keys">{KEYS.map(([key, text]) => <div key={text} className="contents"><dt>{key}</dt><dd>{text}</dd></div>)}</dl>
    <div className="row end"><Button variant="primary" onClick={close}>{tr('Fechar')}</Button></div>
  </Dialog>
);

// ---------- Listas editadas como texto ----------
function TextDialog({ id, title, label, note, initial, rows, save }: { id: string; title: string; label: string; note: string; initial: string; rows: number; save: (text: string) => Promise<string> }) {
  const [text, setText] = useState(initial);
  return (
    <Dialog id={id} className="w-[min(720px,92vw)]" title={title} onClose={close}>
      <label>{label}<Textarea rows={rows} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} /><small>{note}</small></label>
      <div className="row end">
        <Button onClick={close}>{tr('Cancelar')}</Button>
        <Button variant="primary" run={async () => {
          toast(await save(text)); // se falhar, a janela continua aberta com o texto
          close();
          refreshKnowledge();
        }}>{tr('Salvar')}</Button>
      </div>
    </Dialog>
  );
}
function DomainMap() {
  const { repo } = useApp((s) => s.pr)!, list = useDomains();
  return list && <TextDialog id="domains-dialog" title={tr('Mapa de domínios de {repoName}', { repoName: repoName(repo) })} rows={12} label={tr('Um por linha, no formato "Nome: pelo que responde"')} initial={formatDomains(list)}
    note={tr('O Claude reutiliza estes nomes nas próximas análises deste repositório e acrescenta os domínios novos que encontrar.')}
    save={async (text) => {
      await api.setDomains(repo, parseDomains(text));
      return tr('Mapa salvo. Ele vale a partir da próxima análise.');
    }} />;
}
function Lessons() {
  const { repo } = useApp((s) => s.pr)!, list = useLessons();
  return list && <TextDialog id="lessons-dialog" title={tr('O que o Claude aprendeu em {repoName}', { repoName: repoName(repo) })} rows={12} label={tr('Um por linha')} initial={list.join('\n')}
    note={tr('O Claude recebe esta lista em cada análise do repositório e deixa de apontar o que o motivo cobrir. O que ele omitir aparece na análise. Quando passam de 60, os antigos são resumidos pelo Claude e os 20 mais recentes ficam como estão.')}
    save={async (text) => tr('{plural}. Valem a partir da próxima análise.', { plural: plural((await api.setLessons(repo, text.split('\n'))).length, tr('aprendizado salvo'), tr('aprendizados salvos')) })} />;
}

// Dispensar um problema e, se a pessoa quiser, ensinar o motivo ao Claude.
function Dismiss({ finding }: { finding: Finding }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog id="dismiss-dialog" title={tr('Dispensar problema')} onClose={close}>
      <p><Rich text={finding.title} /></p>
      <label>{tr('Por que não é um problema? (opcional)')}<Textarea rows={3} placeholder={tr('Ex.: o gateway já valida este campo antes de chegar aqui')} value={reason} onChange={(e) => setReason(e.target.value)} />
        <small>{tr('Com um motivo, o Claude aprende a não repetir este tipo de apontamento no repositório. Dá para editar em "Editar aprendizados".')}</small>
      </label>
      <div className="row end">
        <Button onClick={close}>{tr('Cancelar')}</Button>
        <Button variant="primary" onClick={() => {
          close();
          dismiss(finding, findingKey(finding), reason.trim());
        }}>{tr('Dispensar')}</Button>
      </div>
    </Dialog>
  );
}

// ---------- Envio da revisão ----------
const RESULTS: [ReviewEvent, ReactNode][] = [
  ['COMMENT', <span><MessageSquare className="icon" />{tr('Comentar')}</span>],
  ['APPROVE', <span className="ok"><CircleCheck className="icon" />{tr('Aprovar')}</span>],
  ['REQUEST_CHANGES', <span className="bad"><CircleX className="icon" />{tr('Pedir mudanças')}</span>],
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
        {!isCurrent(diff, d) && <Chip className="warn">{tr('O código mudou')}</Chip>}<span className="spacer" />
        <IconButton label={tr('Excluir rascunho')} onClick={() => removeDraft(d)}><Trash2 className="icon" /></IconButton>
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
    if (drafts.some((d) => !isCurrent(diff, d))) return setError(tr('Há rascunhos em linhas que mudaram. Exclua-os ou refaça-os antes de enviar.'));
    setSending(true);
    try {
      const partial = await api.submitReview(pr.id, { event: own ? 'COMMENT' : event, body, comments: drafts });
      if (partial) {
        // o que já foi publicado sai dos rascunhos, para a próxima tentativa não repetir
        await updateWork((w) => ({ ...w, drafts: w.drafts.filter((d) => !drafts.slice(0, partial.sent).includes(d)), body: partial.body ? '' : w.body }), pr);
        setError(tr('A revisão foi enviada só em parte: {v0}. O que falta continua aqui. {error}', { v0: [partial.sent && plural(partial.sent, tr('comentário publicado'), tr('comentários publicados')), partial.body && tr('resumo publicado')].filter(Boolean).join(' e '), error: partial.error }));
      } else {
        await updateWork((w) => ({ ...w, drafts: w.drafts.filter((d) => !drafts.includes(d)), body: '' }), pr);
        close();
        toast(tr('Revisão enviada ao {hostName}.', { hostName: hostName(pr.repo) }));
      }
      await reloadDiscussion();
    } catch (e) {
      setError(errorText(e)); // os rascunhos continuam salvos
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog id="review-dialog" className="w-[min(720px,92vw)]" title={tr('Enviar revisão ao {hostName}', { hostName: hostName(pr.repo) })} onClose={close}>
      <form id="review-form" onSubmit={(e) => {
        e.preventDefault();
        send().catch(report);
      }}>
        <label>{tr('Resumo')}<Textarea name="body" rows={5} placeholder={tr('Opcional ao comentar ou aprovar. Aceita Markdown.')} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        {review && <Button id="use-summary" variant="link" onClick={() => setBody([body.trim(), review.summary].filter(Boolean).join('\n\n'))}><Sparkles className="icon" />{tr('Inserir o resumo da análise')}</Button>}
        <fieldset>
          <legend>{tr('Resultado')}</legend>
          {RESULTS.map(([value, label]) => <label key={value}><input type="radio" name="event" value={value} disabled={own && value !== 'COMMENT'} checked={(own ? 'COMMENT' : event) === value} onChange={() => setEvent(value)} />{label}</label>)}
          {own && <small>{tr('Na sua própria PR, só dá para comentar.')}</small>}
        </fieldset>
        <h3>{tr('Comentários que serão publicados')}</h3>
        <div id="review-drafts" className="cards">
          {drafts.length ? drafts.map((d, i) => <DraftCard key={`${d.path}${d.side}${d.line}${i}`} d={d} />) : <p className="muted">{tr('Nenhum comentário de linha. Para criar, passe o mouse sobre uma linha do diff e clique no balão.')}</p>}
        </div>
        {error && <p id="review-error" className="error" role="alert">{error}</p>}
        <div className="row end">
          <Button onClick={close}>{tr('Cancelar')}</Button>
          <Button id="review-send" type="submit" variant="primary" disabled={sending}><Send className="icon" />{tr('Enviar revisão')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- Merge, com o que ainda está pendente à vista ----------
const METHOD: Record<string, string> = { merge: tr('Criar um commit de merge'), squash: tr('Juntar tudo em um commit (squash)'), rebase: tr('Reaplicar os commits (rebase)'),
  merge_commit: tr('Criar um commit de merge'), fast_forward: tr('Avançar a branch, sem commit de merge (fast-forward)'), squash_fast_forward: tr('Juntar tudo em um commit, só se der para avançar (squash, fast-forward)'), rebase_fast_forward: tr('Reaplicar os commits e avançar (rebase, fast-forward)'), rebase_merge: tr('Reaplicar os commits e criar um commit de merge (rebase, merge)') };
const NO_MESSAGE = ['rebase', 'fast_forward', 'rebase_fast_forward']; // não criam commit novo
const STATE: Record<string, string> = { BLOCKED: tr('As regras do repositório ainda não foram atendidas, como aprovações ou checks obrigatórios.'), BEHIND: tr('A branch está atrás da de destino.'), UNSTABLE: tr('Há checks falhando ou em andamento.'), DIRTY: tr('Há conflitos com a branch de destino.') };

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
    info.decision === 'CHANGES_REQUESTED' && tr('Alguém pediu mudanças e ainda não aprovou.'),
    open && tr('{plural} no código.', { plural: plural(open, tr('conversa aberta'), tr('conversas abertas')) }),
    work.drafts.length && `${plural(work.drafts.length, tr('comentário seu ainda não foi enviado'), tr('comentários seus ainda não foram enviados'))}.`,
    serious && tr('{plural} sem tratamento.', { plural: plural(serious, tr('problema grave apontado pelo Claude'), tr('problemas graves apontados pelo Claude')) }),
    stale && tr('A análise do Claude é anterior aos últimos commits.'),
    ...pendingActions(review).map((i) => tr('Fora do código: {action}', { action: i.action })),
  ].filter((w): w is string => !!w);
  async function send() {
    setError('');
    setSending(true);
    try {
      const { queued } = await api.merge(pr.id, { method, title, message });
      close();
      toast(queued ? tr('O {hostName} aceitou o merge da PR #{number}, mas ainda não terminou. Recarregue daqui a pouco para conferir.', { hostName: hostName(pr.repo), number: pr.number }) : tr('PR #{number} mesclada em {base}.', { number: pr.number, base: pr.base }));
      if (pr === useApp.getState().pr) reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog id="merge-dialog" title={tr('Mesclar a PR #{number} em {base}', { number: pr.number, base: pr.base })} onClose={close}>
      <form onSubmit={(e) => {
        e.preventDefault();
        send();
      }}>
        {info.blocked && <Banner text icon={CircleX}>{info.blocked}</Banner>}
        {warnings.length > 0 && <Banner icon={TriangleAlert}><strong>{tr('Antes de mesclar, confira:')}</strong><ul>{warnings.map((w) => <li key={w}><Rich text={w} /></li>)}</ul></Banner>}
        {!info.blocked && <div className="mt-4">
          <label>{tr('Método')}{' '}<Select name="method" className="my-1 block w-full" value={method} onChange={(e) => setMethod(e.target.value)}>{info.methods.map((m) => <option key={m} value={m}>{METHOD[m] ?? m}</option>)}</Select></label>
          {!NO_MESSAGE.includes(method) && <>
            <label>{tr('Título do commit')}{' '}<Input name="title" className="my-1 block w-full" placeholder={tr('Em branco, vale o padrão do repositório')} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>{tr('Mensagem')}{' '}<Textarea name="message" rows={3} placeholder={tr('Só é usada se houver um título')} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
          </>}
          <p className="muted">{tr('O merge vai para o')}{' '}{hostName(pr.repo)}{' '}{tr('na hora e não pode ser desfeito por aqui. A branch não é apagada.')}</p>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          {plan && <Button onClick={() => {
            close();
            showTab('conflicts');
          }}><GitCompareArrows className="icon" />{tr('Resolver conflitos')}</Button>}
          <Button onClick={close}>{tr('Cancelar')}</Button>
          {!info.blocked && <Button id="merge-send" type="submit" variant="primary" disabled={sending}><GitMerge className="icon" />{tr('Mesclar')}</Button>}
        </div>
      </form>
    </Dialog>
  );
}
