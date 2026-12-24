// Análise em grupo: escolher PRs no Início, a página do grupo e o aviso dentro de cada PR.
import { useQuery } from '@tanstack/react-query';
import { Boxes, ExternalLink, LoaderCircle, Square, Trash2 } from 'lucide-react';
import type { Finding, Group, PrGroupNote, Target } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, LABELS, plural, stepText } from '@/lib/format';
import { qc, repoName } from '@/lib/queries';
import { analyzeGroup, goHome, openFromGroup, openGroup, togglePick, useApp } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { FindingCard } from './Evidence';
import { Banner, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { Button } from './ui/button';
import { tr } from '../../../shared/i18n.ts';

const MAX = 8; // o mesmo limite do processo principal
const RISK = { low: tr('Risco baixo'), medium: tr('Risco médio'), high: tr('Risco alto') };
const nameOf = (i: Target & { title?: string }) => `${repoName(i.repo)}${i.number ? ` #${i.number}` : i.branch ? ` (${i.branch})` : ''}`;
export const useGroups = () => useQuery({ queryKey: ['groups'], queryFn: () => api.groups(), meta: { toast: true } }).data;

function Working({ count }: { count: number }) {
  const progress = useApp((s) => s.progress);
  return (
    <p className="row" role="status"><LoaderCircle className="icon spin" />
      <span>{progress?.step ? tr('O Claude está {stepText}', { stepText: stepText(progress.step) }) : tr('O Claude está analisando as {n} PRs em conjunto…', { n: count })}</span>
      <Button size="sm" onClick={() => api.cancel()}><Square className="icon" />{tr('Interromper')}</Button>
    </p>
  );
}

// ---------- Início ----------
export function PickBox({ item, title }: { item: Target; title: string }) {
  const on = useApp((s) => s.picked.some((p) => p.repo === item.repo && p.number === item.number));
  return <input type="checkbox" className="pick" checked={on} aria-label={tr('Incluir {title} na análise em grupo', { title })} onChange={() => togglePick(item)} />;
}
export function PickBar() {
  const picked = useApp((s) => s.picked), running = useApp((s) => s.running);
  if (running === 'group') return <div id="pick-bar" className="card"><Working count={picked.length} /></div>;
  if (!picked.length) return null;
  const why = picked.length < 2 ? tr('Escolha pelo menos 2 PRs') : picked.length > MAX ? tr('Escolha no máximo {n} PRs', { n: MAX }) : '';
  return (
    <div id="pick-bar" className="card row">
      <Boxes className="icon" /><span>{plural(picked.length, tr('PR escolhida'), tr('PRs escolhidas'))}: {picked.map(nameOf).join(', ')}</span><span className="spacer" />
      <Button onClick={() => useApp.setState({ picked: [] })}>{tr('Limpar')}</Button>
      <Button variant="primary" disabled={!!why || !!running} title={why || tr('O Claude analisa as PRs escolhidas como um conjunto. Gasta do limite do seu plano.')} onClick={() => analyzeGroup(picked)}>{tr('Analisar em grupo')}</Button>
    </div>
  );
}

// ---------- Página do grupo ----------
function GroupFinding({ f, item }: { f: Finding; item: Target }) {
  return (
    <article className={`card finding ${f.severity}`}>
      <div className="comment-head"><Tag className={f.severity}>{LABELS.severity[f.severity]}</Tag><strong><Rich text={f.title} /></strong></div>
      <Button variant="link" onClick={() => openFromGroup(item, f.file, f.line)}><code>{f.file}{f.line ? `:${f.line}` : ''}</code></Button>
      <p><Rich text={f.detail} /></p><p><strong>{tr('Sugestão: ')}</strong><Rich text={f.suggestion} /></p>
    </article>
  );
}
export function GroupView() {
  const g = useApp((s) => s.group)!, running = useApp((s) => s.running);
  const remove = async () => {
    if (!confirm(tr('Excluir esta análise em grupo?'))) return;
    await api.removeGroup(g.id).catch(report);
    qc.invalidateQueries({ queryKey: ['groups'] });
    goHome();
  };
  return (
    <div id="group" className="page">
      <h1><Boxes className="icon" /> {tr('Análise em grupo')}</h1>
      <p className="muted">{plural(g.items.length, 'PR', 'PRs')} · {ago(g.date)}{' '}<Chip className={g.review.risk}>{RISK[g.review.risk]}</Chip></p>
      {running === 'group' ? <Working count={g.items.length} /> : <div className="row">
        <Button disabled={!!running} title={tr('Analisa de novo as mesmas PRs, nas versões atuais. Gasta do limite do seu plano.')} onClick={() => analyzeGroup(g.items)}>{tr('Analisar de novo')}</Button>
        <Button onClick={remove}><Trash2 className="icon" />{tr('Excluir')}</Button>
      </div>}
      <section><h2>{tr('Como as PRs se encaixam')}</h2><p><Rich text={g.review.summary} /></p></section>
      <section><h2>{tr('Ordem de merge e deploy')}</h2><p><Rich text={g.review.order} /></p></section>
      {g.items.map((item, i) => {
        const own = g.review.findings.filter((f) => f.pr === i);
        return (
          <section key={i} className="group-pr">
            <h2><Button variant="link" title={tr('Abrir a PR')} onClick={() => openFromGroup(item)}>{nameOf(item)}: {item.title}<ExternalLink className="icon" /></Button></h2>
            {own.length ? <div className="cards">{own.map((f, j) => <GroupFinding key={j} f={f} item={item} />)}</div> : <p className="muted">{tr('Nenhum problema apontado nesta PR.')}</p>}
          </section>
        );
      })}
    </div>
  );
}

// ---------- Dentro de cada PR ----------
export function GroupNotes() {
  const notes = useApp((s) => s.pr?.groups) ?? [], groups = useGroups();
  const open = (n: PrGroupNote) => {
    const g = groups?.find((x) => x.id === n.id);
    if (g) openGroup(g);
    else toast(tr('Esta análise em grupo não foi encontrada.'), true);
  };
  return notes.map((n) => (
    <Banner key={n.id} icon={Boxes} info>
      <p><strong>{tr('Analisada em grupo com {plural}, {ago}.', { plural: plural(n.count - 1, tr('outra PR'), tr('outras PRs')), ago: ago(n.date) })}</strong>{' '}<Rich text={n.summary} /></p>
      {n.stale ? <p>{tr('A PR mudou depois dessa análise, então os apontamentos dela não aparecem no diff. Analise o grupo de novo para atualizá-los.')}</p>
        : n.findings.length > 0 && <div className="cards">{n.findings.map((f, i) => <FindingCard key={i} f={f} />)}</div>}
      <Button variant="link" onClick={() => open(n)}>{tr('Ver a análise em grupo')}</Button>
    </Banner>
  ));
}
