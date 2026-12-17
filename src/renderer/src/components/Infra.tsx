// Aba Infra: o que a PR exige ou arrisca fora do código.
import { CircleAlert, Coins, Database, Hammer, KeyRound, ListChecks, type LucideIcon, Package, Rocket, Server, TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode } from 'react';
import type { InfraFacts, Review } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, LABELS } from '@/lib/format';
import { prKey } from '@/lib/queries';
import { useApp, useReview } from '@/lib/store';
import { Banner, Empty, FileLink, Rich } from './text';
import { Chip, Tag } from './ui/badge';

const AREA: Record<string, [LucideIcon, string]> = { env: [KeyRound, 'Variável de ambiente'], build: [Hammer, 'Build'], ci: [Rocket, 'CI'], dependency: [Package, 'Biblioteca'], database: [Database, 'Banco de dados'], deploy: [Server, 'Deploy'], cost: [Coins, 'Custo'], other: [CircleAlert, 'Outro'] };
const FILES = { ci: 'CI', database: 'banco de dados', deploy: 'deploy', build: 'build' };
const KIND: Record<string, string> = { dev: 'desenvolvimento', peer: 'peer' };
const CHANGE = { added: ['Nova', 'added'], removed: ['Removida', 'removed'], updated: ['Atualizada', 'modified'] };
const Change = ({ kind }: { kind: keyof typeof CHANGE }) => <Tag className={CHANGE[kind][1]}>{CHANGE[kind][0]}</Tag>;
const Block = ({ title, rows }: { title: string; rows: ReactNode[] }) => rows.length > 0 && <section><h2>{title} ({rows.length})</h2><ul className="facts card">{rows.map((r, i) => <li key={i}>{r}</li>)}</ul></section>;

export const pendingActions = (review: Review | null) => (review?.infra?.items ?? []).filter((i) => i.action.trim());

function FromClaude() {
  const review = useReview(), infra = review?.infra;
  if (!infra) return <section className="card"><p className="muted">{review ? 'Esta análise é anterior à seção de infraestrutura. Analise de novo para o Claude avaliar riscos e custos.' : 'Analise a PR para o Claude avaliar riscos, custos e o que fazer antes do deploy.'}</p></section>;
  const actions = pendingActions(review);
  return <>
    <p className="lead"><Rich text={infra.summary} /></p>
    {actions.length > 0 && <section className="card"><h2>O que precisa ser feito fora do código</h2><ul className="facts">{actions.map((i) => <li key={i.title + i.action}><ListChecks className="icon" /><span><Rich text={i.action} /></span></li>)}</ul></section>}
    {infra.items.length > 0 && <section><h2>Pontos de atenção ({infra.items.length})</h2><div className="cards">{infra.items.map((i) => {
      const [Icon, name] = AREA[i.area] ?? [CircleAlert, i.area];
      return (
        <article key={i.title + i.file} className={`card finding ${i.severity}`}>
          <div className="comment-head"><Chip><Icon className="icon" />{name}</Chip><Tag className={i.severity}>{LABELS.severity[i.severity]}</Tag><strong><Rich text={i.title} /></strong></div>
          {i.file && <FileLink path={i.file} line={i.line} />}<p><Rich text={i.detail} /></p>
        </article>
      );
    })}</div></section>}
  </>;
}

function Detected({ r }: { r: InfraFacts }) {
  const none = !r.env.length && !r.deps.length && !r.scripts.length && !r.areas.length;
  return <>
    {none && <p className="muted">Nenhuma variável de ambiente, biblioteca, arquivo de build, CI, deploy ou banco mudou.</p>}
    {r.stale.length > 0 && <Banner icon={TriangleAlert}>{r.stale.map((s) => <p key={s.file}><code>{s.file}</code> mudou as bibliotecas, mas <code>{s.lock}</code> não foi atualizado.</p>)}</Banner>}
    {r.unread.length > 0 && <Banner icon={TriangleAlert}><p>Não foi possível ler: {r.unread.join(', ')}. Confira as bibliotecas à mão.</p></Banner>}
    <Block title="Variáveis de ambiente" rows={r.env.map((v) => <><Change kind={v.change} /><code>{v.name}</code><FileLink {...v.places[0]} />
      {v.change !== 'added' ? <span className="muted">nada mais no repositório a cita</span> : !v.documented && <Chip className="medium" title="Não aparece em .env de exemplo nem em arquivos .md">Sem documentação</Chip>}</>)} />
    <Block title="Bibliotecas" rows={r.deps.map((d) => <><Change kind={d.change} /><code>{d.name}</code><span>{d.change !== 'updated' ? (d.to ?? d.from) : d.from === d.to ? `mudou para ${KIND[d.kind] ?? 'produção'}` : `${d.from} → ${d.to}`}</span>
      {d.to?.startsWith('workspace:') && <Chip>deste repositório</Chip>}{KIND[d.kind] && <Chip>{KIND[d.kind]}</Chip>}{d.breaking && <Chip className="medium">Pode quebrar compatibilidade</Chip>}<FileLink path={d.file} /></>)} />
    <Block title="Comandos e versões de runtime" rows={r.scripts.map((s) => <><Change kind={s.from === null ? 'added' : s.to === null ? 'removed' : 'updated'} /><code>{s.name}</code>{s.to !== null && <code>{s.to.slice(0, 200)}</code>}
      {s.onInstall && <Chip className="medium">Roda sozinho na instalação</Chip>}<FileLink path={s.file} /></>)} />
    {Object.entries(Object.groupBy(r.areas, (a) => a.area)).map(([area, list]) => {
      const [Icon] = AREA[area];
      return <Fragment key={area}><Block title={`Arquivos de ${FILES[area as keyof typeof FILES]}`} rows={list.map((a) => <><Icon className="icon" /><FileLink path={a.path} /></>)} /></Fragment>;
    })}
  </>;
}

export function Infra() {
  const pr = useApp((s) => s.pr)!;
  const { data, error } = useQuery({ queryKey: prKey('infra'), queryFn: () => api.infra(pr.id), enabled: !pr.unavailable });
  return (
    <div id="infra-body">
      <FromClaude />
      {data ? <><h2 className="divider">Detectado no diff, sem IA</h2><Detected r={data} /></> : error ? <Empty icon={CircleAlert} text={errorText(error)} /> : !pr.unavailable && <p className="muted">Lendo o diff…</p>}
    </div>
  );
}
