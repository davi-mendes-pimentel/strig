// Aba Responsividade: o que o Claude apontou sobre tamanhos de tela e fluidez, e o que o navegador mede de verdade.
import { CircleCheck, Eye, Gauge, Ruler, TabletSmartphone, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { FindingKind, Measured } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { nf } from '@/lib/format';
import { useApp, useReview } from '@/lib/store';
import { FindingCard, ofKind } from './Evidence';
import { needBase, openScreen, useFront } from './Screens';
import { Banner, Empty, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const WIDTH: Record<number, string> = { 360: tr('Celular'), 768: tr('Tablet'), 1280: tr('Desktop') };
// Limites do Core Web Vitals (CLS) e do Lighthouse (TBT).
const level = (n: number, ok: number, bad: number) => (n <= ok ? 'low' : n <= bad ? 'medium' : 'high');

function Results({ list }: { list: Measured[] }) {
  const [first] = list, moved = list.find((m) => m.moved)?.moved, missed = list.find((m) => m.missed)?.missed;
  return <>
    {moved && <Banner text icon={TriangleAlert}>{tr('O site levou a')}{' '}{moved}{tr(', então a medição é dessa página. Se ele pediu login, entre pela janela da prévia e meça de novo.')}</Banner>}
    {missed && <Banner text icon={TriangleAlert}>{tr('Não encontrei "')}{missed}{tr('" para clicar. A medição é da tela antes desse clique.')}</Banner>}
    {first.noViewport && <Banner text icon={TriangleAlert}>{tr('A página não tem a tag')}{' '}<code>{tr('meta viewport')}</code>{tr(', e o celular a mostra encolhida, como no desktop.')}</Banner>}
    <table className="measures">
      <thead><tr><th>{tr('Largura')}</th><th>{tr('Cabe na tela?')}</th><th>{tr('Pula ao carregar?')}</th><th>{tr('Trava ao carregar?')}</th></tr></thead>
      <tbody>{list.map((m) => (
        <tr key={m.width}>
          <td>{WIDTH[m.width]} <span className="muted">{m.width}{' '}{tr('px')}</span></td>
          <td>{m.overflow ? <><Tag className="high">{tr('Passa')}{' '}{nf.format(m.overflow)}{' '}{tr('px')}</Tag>{m.culprits.map((c) => <code key={c}>{c}</code>)}</> : m.noViewport && m.width < 600 ? <Tag className="medium">{tr('Encolhe para caber')}</Tag> : <Tag className="low">{tr('Cabe')}</Tag>}</td>
          <td><Tag className={level(m.shift, 0.1, 0.25)}>{m.shift <= 0.1 ? tr('Não') : tr('Sim')}</Tag> <span className="muted" title={tr('Soma dos saltos de layout. Até 0,1 é bom; acima de 0,25, ruim')}>{nf.format(m.shift)}</span></td>
          <td><Tag className={level(m.blocked, 200, 600)}>{m.blocked <= 200 ? tr('Não') : tr('Sim')}</Tag> <span className="muted" title={tr('Tempo em que a página não respondeu, somando o que passou de 50 ms em cada tarefa')}>{nf.format(m.blocked)}{' '}{tr('ms')}</span></td>
        </tr>
      ))}</tbody>
    </table>
  </>;
}
function MeasureRow({ name, initial, clicks, base }: { name: string; initial: string; clicks: string[]; base: string }) {
  const pr = useApp((s) => s.pr)!;
  const [route, setRoute] = useState(initial), [list, setList] = useState<Measured[]>();
  return (
    <article className="card">
      <div className="row"><strong><Rich text={name} /></strong><Input className="min-w-40 flex-1 font-mono text-[13px]" aria-label={tr('Caminho de {name}', { name })} spellCheck={false} value={route} onChange={(e) => setRoute(e.target.value)} />
        <Button run={async () => (base ? setList(await api.measure(pr.id, { base, route, clicks })) : needBase())}><Ruler className="icon" />{tr('Medir')}</Button></div>
      {list && <div className="mt-3" aria-live="polite"><Results list={list} /></div>}
    </article>
  );
}

const Kind = ({ kind, icon, title, summary, none }: { kind: FindingKind; icon: typeof Gauge; title: string; summary?: string; none: string }) => {
  const found = ofKind(useReview(), kind);
  return <section><h2>{title} ({found.length})</h2>{summary && <p><Rich text={summary} /></p>}<div className="cards">{found.length ? found.map((f) => <FindingCard key={`${f.file}:${f.line}:${f.title}`} f={f} code />) : <Empty icon={icon} text={none} />}</div></section>;
};

export function Layout() {
  const review = useReview(), stale = useApp((s) => s.saved?.stale), { pr, base } = useFront();
  const layout = review?.layout, screens = review?.screens ?? [];
  return (
    <div id="layout-body">
      {stale && layout && <Banner text icon={TriangleAlert}>{tr('A PR mudou depois desta análise. Os trechos de código não aparecem, porque as linhas podem ser outras.')}</Banner>}
      {layout ? <>
        <Kind kind="responsive" icon={CircleCheck} title={tr('Responsividade')} summary={layout.responsive} none={tr('O Claude não encontrou tela que quebre no que a PR altera.')} />
        <Kind kind="fluid" icon={CircleCheck} title={tr('Fluidez')} summary={layout.fluid} none={tr('O Claude não encontrou nada que trave, pisque ou pule no que a PR altera.')} />
        {layout.checks.length > 0 && <section><h2>{tr('Confira com os próprios olhos')}</h2><div className="cards">{layout.checks.map((c, i) => {
          const s = screens.find((x) => x.name === c.screen) ?? (screens.length === 1 ? screens[0] : undefined); // o Claude às vezes muda o nome
          return <article key={i} className="card row"><Chip>{c.width}{' '}{tr('px')}</Chip><span className="min-w-0 flex-1"><strong>{c.screen}: </strong><Rich text={c.look} /></span>{s && !pr.unavailable && <Button run={() => openScreen(base, s.route, s.clicks, c.width)}><Eye className="icon" />{tr('Abrir em')}{' '}{c.width}{' '}{tr('px')}</Button>}</article>;
        })}</div></section>}
      </> : <Empty icon={TabletSmartphone} text={review ? tr('Esta análise é anterior a esta seção. Analise de novo para o Claude procurar telas que quebram, travam ou pulam.') : tr('Analise a PR para o Claude procurar telas que quebram, travam ou pulam.')} />}
      {!pr.unavailable && <section id="measure"><h2>{tr('Medir no navegador')}</h2>
        <p className="muted">{tr('Não usa o Claude. Abre cada tela em')}{' '}{Object.entries(WIDTH).map(([w, n]) => `${n.toLowerCase()} (${w} px)`).join(', ')}{' '}{tr('e vê o que passa da largura, pula ou trava.')}{' '}{base ? <>{tr('Usando')}{' '}<code>{base}</code>{tr(', que se troca na aba Telas.')}</> : tr('O endereço do frontend se informa na aba Telas.')}{' '}{tr('Num servidor de desenvolvimento, o tempo travado sai maior que em produção.')}</p>
        <div className="cards">{screens.map((s) => <MeasureRow key={s.name + s.route} name={s.name} initial={s.route} clicks={s.clicks} base={base} />)}<MeasureRow name="Outra tela" initial="/" clicks={[]} base={base} /></div>
      </section>}
    </div>
  );
}
