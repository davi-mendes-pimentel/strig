// Aba Conflitos: os dois lados de cada trecho, a proposta do Claude e a sua decisão.
import { CircleCheck, Copy, Eye, File, GitMerge, Sparkles, TriangleAlert, Upload } from 'lucide-react';
import { useState } from 'react';
import type { Applied, Choice, ConflictFile, ConflictPart, Conflicts as Plan, ConflictState, SavedPick } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, plural, stepText, tokens } from '@/lib/format';
import { languageOf } from '@/lib/highlight';
import { exploreNow, hostName, modelNow, useConflicts } from '@/lib/queries';
import { updateWork, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Banner, Chevron, CodeBlock, FileLink, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { Button } from './ui/button';
import { Select, Textarea } from './ui/field';

const CONFIDENCE = { high: ['low', 'Confiança alta'], medium: ['medium', 'Confiança média'], low: ['high', 'Confiança baixa'] };
// As decisões valem para um conflito específico; se os lados mudaram, começa do zero.
const stateFor = (plan: Plan, saved?: ConflictState): ConflictState => (saved?.key === plan.key ? saved : { key: plan.key, answer: null, usage: null, picks: {} });
const proposalOf = (s: ConflictState, id: number) => s.answer?.items.find((i) => i.id === id);
// Na tela a escolha pode ser "ai"; para aplicar vale o que a proposta diz.
function decisionOf(s: ConflictState, id: number) {
  const { choice, code } = s.picks[id];
  if (choice !== 'ai') return { choice, code };
  const ai = proposalOf(s, id)!;
  return { choice: ai.choice as Choice, code: ai.code };
}
const textOf = (part: ConflictPart, d: { choice: Choice; code?: string }) =>
  d.choice === 'custom' ? d.code! : d.choice === 'both' ? part.a + (part.a && !part.a.endsWith('\n') ? '\n' : '') + part.b : part[d.choice];
const solvable = (f: ConflictFile) => !!f.parts || f.kept != null;

function More({ title, children }: { title: string; children: React.ReactNode }) {
  return <details><summary className="muted"><Chevron />{title}</summary>{children}</details>;
}

// Um conflito. Sem `part`, a decisão é sobre o arquivo inteiro.
function ConflictCard({ plan, file, id, part, around }: { plan: Plan; file: ConflictFile; id: number; part?: ConflictPart; around?: [string, string] }) {
  const state = stateFor(plan, useApp((s) => s.work.conflicts));
  const ai = proposalOf(state, id), pick: SavedPick | undefined = state.picks[id], language = languageOf(file.path);
  const decide = (next: SavedPick) => updateWork((w) => {
    const s = stateFor(plan, w.conflicts);
    return { ...w, conflicts: { ...s, picks: { ...s.picks, [id]: next } } };
  });
  const whole = (key: 'a' | 'b') => `${file.deletedBy === key ? `Apagar, como no lado ${key.toUpperCase()}:` : `Versão do lado ${key.toUpperCase()}:`} ${plan.labels[key]}`;
  const side = (key: 'a' | 'b') => <div className="side"><h4>{key.toUpperCase()} · {plan.labels[key]}</h4>{ai && <p className="muted"><Rich text={ai[key]} /></p>}{part && <CodeBlock text={part[key]} language={language} />}</div>;
  return (
    <article className={`card conflict ${pick ? 'decided' : ''}`}>
      <div className="comment-head">
        {pick ? <CircleCheck className="icon ok" /> : <TriangleAlert className="icon warn" />}<strong>{part ? `Conflito ${id}` : 'Arquivo inteiro'}</strong>
        {ai && <Tag className={CONFIDENCE[ai.confidence][0]}>{CONFIDENCE[ai.confidence][1]}</Tag>}<span className="spacer" />
        <Select aria-label={`Como resolver o conflito ${id}`} value={pick?.choice ?? ''} onChange={(e) => {
          const choice = e.target.value as SavedPick['choice'];
          decide(choice === 'custom' ? { choice, code: pick ? textOf(part!, decisionOf(state, id)) : part!.a + part!.b } : { choice });
        }}>
          <option value="" disabled>Escolha…</option>
          {ai && <option value="ai">Proposta do Claude</option>}
          <option value="a">{part ? `Só o lado A: ${plan.labels.a}` : whole('a')}</option><option value="b">{part ? `Só o lado B: ${plan.labels.b}` : whole('b')}</option>
          {part && <><option value="both">Os dois: A, depois B</option><option value="custom">Editar à mão</option></>}
        </Select>
      </div>
      {ai && <p><strong>Proposta: </strong><Rich text={ai.how} /></p>}
      {ai?.check && <Banner text icon={Eye}><strong>Confira: </strong><Rich text={ai.check} /></Banner>}
      {(part || ai) && <div className="sides">{side('a')}{side('b')}</div>}
      {part && <More title="Versão original, antes dos dois lados"><CodeBlock text={part.base} language={language} /></More>}
      {file.kept != null && <More title="Conteúdo do arquivo no lado que o manteve"><CodeBlock text={file.kept} language={language} /></More>}
      {part && pick && <div><h4>Como fica</h4>
        {pick.choice === 'custom'
          ? <Textarea className="font-mono text-[12px]/[1.6] whitespace-pre [tab-size:4]" aria-label={`Código final do conflito ${id}`} rows={Math.min(20, pick.code!.split('\n').length + 1)} spellCheck={false} value={pick.code} onChange={(e) => decide({ choice: 'custom', code: e.target.value })} />
          : <div className="merge-result"><CodeBlock className="around" text={around![0]} language={language} /><CodeBlock text={textOf(part, decisionOf(state, id))} language={language} /><CodeBlock className="around" text={around![1]} language={language} /></div>}
      </div>}
    </article>
  );
}

function FileConflicts({ plan, file }: { plan: Plan; file: ConflictFile }) {
  const note = !file.ids.length ? 'Os dois lados apagaram ou moveram este caminho. Ele sai do resultado.'
    : file.deletedBy === 'a' || file.deletedBy === 'b' ? `O lado ${file.deletedBy.toUpperCase()} (${plan.labels[file.deletedBy]}) apagou este arquivo, e o outro o alterou.`
      : file.generated ? 'Arquivo gerado: escolha um lado e gere-o de novo depois (por exemplo, com npm install). Ele não é enviado ao Claude.'
        : file.special ? 'Não é possível combinar este arquivo por trechos (binário, link ou mudança de tipo). Escolha um dos lados.' : null;
  const lines = (part: string | ConflictPart | undefined, from: number, to?: number) => (typeof part === 'string' ? part.split(/(?<=\n)/).slice(from, to).join('') : '');
  let n = 0;
  return (
    <section className="conflict-file">
      <h3><File className="icon" /><FileLink path={file.path} title="Ver no diff" />{file.parts && <Chip>{plural(file.ids.length, 'conflito', 'conflitos')}</Chip>}</h3>
      {note && <p className="muted">{note}</p>}
      {file.parts ? file.parts.map((p, i) => typeof p !== 'string' && <ConflictCard key={i} plan={plan} file={file} id={file.ids[n++]} part={p} around={[lines(file.parts![i - 1], -3), lines(file.parts![i + 1], 0, 3)]} />) : file.ids.map((id) => <ConflictCard key={id} plan={plan} file={file} id={id} />)}
    </section>
  );
}

const DURING = { merge: 'um merge', rebase: 'um rebase', 'cherry-pick': 'um cherry-pick', revert: 'um revert', stash: 'a aplicação de um stash' };
const NEXT: Record<string, string> = { merge: 'git commit', rebase: 'git rebase --continue', 'cherry-pick': 'git cherry-pick --continue', revert: 'git revert --continue' };

const intoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' }); // fora do componente: só roda ao aparecer
function Done({ r }: { r: Applied }) {
  const pr = useApp((s) => s.pr)!;
  const command = r.kind === 'work' ? `git add -A -- ${r.files.map((f) => `'${f.replaceAll("'", "'\\''")}'`).join(' ')}${NEXT[r.state ?? ''] ? `\n${NEXT[r.state!]}` : ''}` : `git switch ${r.branch}`;
  const copy = (label: string, text: string) => <Button run={async () => {
    await navigator.clipboard.writeText(text);
    toast('Copiado.');
  }}><Copy className="icon" />{label}</Button>;
  return (
    <section id="conflict-done" className="card" role="status" ref={intoView}>
      <h3><CircleCheck className="icon ok" />{r.kind === 'work' ? 'Arquivos escritos' : `Merge criado na branch ${r.branch}`}</h3>
      <p>{r.kind === 'work' ? `Confira, rode os testes e conclua no terminal.${r.state === 'stash' ? ' O stash continua guardado até você apagá-lo.' : ''}` : 'Antes de enviar, vale rodar os testes nela:'}</p><pre>{command}</pre>
      {r.kind === 'work' && r.backup && <p className="muted">O que havia antes está em {r.backup}</p>}
      <div className="row">
        {r.kind === 'merge' && r.canPush && <Button variant="primary" run={async () => {
          if (!confirm(`Enviar o merge para a branch "${pr.head}" de ${r.to}, no ${hostName(pr.repo)}? Outras pessoas passam a ver este commit.`)) return;
          await api.pushConflicts(pr.id);
          toast(`Merge enviado para ${pr.head}. Recarregue para ver a PR atualizada.`);
          if (pr === useApp.getState().pr) useApp.setState({ newCommits: true });
        }}><Upload className="icon" />Enviar para {pr.head}</Button>}
        {copy('Copiar comando', command)}{copy('Copiar relatório', r.report)}
      </div>
      <More title={r.kind === 'work' ? 'Relatório' : 'Relatório que foi para a mensagem do commit'}><pre className="plain">{r.report}</pre></More>
    </section>
  );
}

export function Conflicts() {
  const { plan } = useConflicts();
  return plan && <Resolve plan={plan} />;
}
function Resolve({ plan }: { plan: Plan }) {
  const pr = useApp((s) => s.pr)!, progress = useApp((s) => s.progress);
  const state = stateFor(plan, useApp((s) => s.work.conflicts));
  const [working, setWorking] = useState(false), [done, setDone] = useState<Applied | null>(null);
  const { answer, usage, picks } = state, work = plan.kind === 'work';
  const ids = plan.files.flatMap((f) => f.ids), left = ids.filter((id) => !picks[id]).length;

  async function ask() {
    setWorking(true);
    useApp.setState({ progress: null });
    try {
      const { usage: spent, ...next } = await api.resolveConflicts(pr.id, modelNow(), exploreNow());
      const answered = new Set(next.items.map((i) => i.id));
      // a proposta nova não apaga o que a pessoa decidiu por conta própria
      updateWork((w) => {
        const s = stateFor(plan, w.conflicts);
        const own = Object.entries(s.picks).filter(([, p]) => p.choice !== 'ai');
        return { ...w, conflicts: { ...s, answer: next, usage: spent, picks: { ...Object.fromEntries([...answered].map((id) => [id, { choice: 'ai' as const }])), ...Object.fromEntries(own) } } };
      }, pr);
      const missing = plan.files.filter(solvable).flatMap((f) => f.ids).filter((id) => !answered.has(id)).length;
      if (missing) toast(`O Claude deixou ${plural(missing, 'conflito', 'conflitos')} sem proposta. Decida ${missing === 1 ? 'esse' : 'esses'} à mão.`, true);
    } catch (e) {
      toast(errorText(e), errorText(e) !== 'Análise cancelada.');
    } finally {
      setWorking(false);
    }
  }
  const status = !working ? (answer && usage ? `${usage.model} · ${tokens(usage)}` : 'O Claude recebe os trechos em conflito e os commits de cada lado. Modelo e consulta ao repositório seguem o que está escolhido na aba Análise.')
    : !progress ? 'O Claude está lendo os dois lados…' : progress.step ? `O Claude está ${stepText(progress.step)}` : 'O Claude está escrevendo a resolução…';
  return (
    <div id="conflicts-body">
      <section className="card">
        <p>{work ? `Sua pasta está no meio de ${DURING[plan.state!]}, com ` : <><code>{plan.labels.b}</code> entra em <code>{plan.labels.a}</code> com </>}{plural(plan.total, 'decisão', 'decisões')} a tomar em {plural(plan.files.length, 'arquivo', 'arquivos')}.</p>
        <div className="row">
          {plan.files.some(solvable) && <Button id="conflict-ask" variant={answer ? 'default' : 'primary'} disabled={working} onClick={ask}><Sparkles className="icon" />{answer ? 'Pedir outra proposta' : 'Propor resolução com o Claude'}</Button>}
          {working && <Button onClick={() => api.cancel()}>Cancelar</Button>}
        </div>
        <p id="conflict-status" className="muted" role="status">{status}</p>
      </section>
      {answer && <section><h2>Relatório</h2><p><Rich text={answer.summary} /></p>
        {answer.beyond.length > 0 && <Banner icon={TriangleAlert}><strong>Fora dos conflitos, o merge também pode quebrar:</strong><ul>{answer.beyond.map((b) => <li key={b.file + b.title}><span className="path">{b.file}{b.line ? `:${b.line}` : ''}</span> <Rich text={`${b.title}. ${b.detail}`} /></li>)}</ul></Banner>}</section>}
      {plan.files.map((f) => <FileConflicts key={f.path} plan={plan} file={f} />)}
      <section id="conflict-end" className="card">
        <p id="conflict-left">{left ? `Falta decidir ${left} de ${plan.total}.` : work ? 'Os arquivos da sua pasta serão reescritos, com uma cópia do que há hoje. Você confere e dá o git add.' : 'Cria um commit de merge numa branch nova. Sua pasta e suas branches não mudam, e nada é enviado.'}</p>
        <Button id="conflict-apply" variant="primary" disabled={working || left > 0} run={async () => {
          if (work && !confirm(`Reescrever ${plural(plan.files.length, 'arquivo', 'arquivos')} na sua pasta com esta resolução?`)) return;
          setDone(await api.applyConflicts(pr.id, Object.fromEntries(ids.map((id) => [id, decisionOf(state, id)])), answer, ids.filter((id) => picks[id].choice !== 'ai')));
        }}><GitMerge className="icon" />{work ? 'Escrever nos arquivos' : 'Criar o merge numa branch local'}</Button>
      </section>
      {done && <Done r={done} />}
    </div>
  );
}
