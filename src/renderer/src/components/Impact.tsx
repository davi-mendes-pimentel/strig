// Aba Impacto: o que a PR altera, quem usa e o que ficou de fora.
import { CircleAlert, Waypoints } from 'lucide-react';
import { useMemo } from 'react';
import { toMermaid } from '../../../shared/graph.ts';
import type { ImpactSymbol, Use } from '../../../shared/types.ts';
import { errorText, plural } from '@/lib/format';
import { useImpact } from '@/lib/queries';
import { goTo, push, useApp } from '@/lib/store';
import { Mermaid } from './Mermaid';
import { Chevron, Empty, Loading } from './text';
import { Chip, Count } from './ui/badge';
import { Button } from './ui/button';
import { tr } from '../../../shared/i18n.ts';

const outside = (s: ImpactSymbol) => s.uses.filter((u) => !u.changed && !u.test);

const Uses = ({ title, uses }: { title: string; uses: Use[] }) => uses.length > 0 && (
  <details className="ref-file">
    <summary><Chevron /><span>{title}</span><Count>{uses.length}</Count></summary>
    {uses.slice(0, 100).map((u, i) => <button key={i} className="ref" title={`${u.path}:${u.line}`} onClick={() => push({ kind: 'file', loc: u })}><span className="ref-path">{u.path}:{u.line}</span><span className="code-text">{u.text}</span></button>)}
    {uses.length > 100 && <p className="muted">{tr('Mostrando 100 de')}{' '}{uses.length}.</p>}
  </details>
);

function SymbolCard({ s }: { s: ImpactSymbol }) {
  const out = outside(s), tests = s.uses.filter((u) => u.test);
  return (
    <article className={`card impact ${out.length && !s.isNew ? (s.declaration ? 'high' : 'medium') : ''}`}>
      <div className="comment-head">
        <Button variant="link" onClick={() => push({ kind: 'file', loc: { path: s.path, line: s.line, changed: true } })}><code>{s.name}</code></Button><span className="muted">{s.kind}</span>
        {s.isNew ? <Chip>{tr('Novo')}</Chip> : s.declaration && <Chip className="medium">{tr('Declaração alterada')}</Chip>}
        {!tests.length && <Chip>{tr('Nenhum teste o cita')}</Chip>}{!s.confirmed && <Chip title={tr('Sem servidor de linguagem: pode incluir homônimos')}>{tr('Por texto')}</Chip>}
      </div>
      <p className="muted path">{s.path}:{s.line}</p>
      {!s.uses.length && <p className="muted">{tr('Nenhum uso encontrado no repositório.')}</p>}
      <Uses title={tr('Fora da PR')} uses={out} /><Uses title={tr('Em arquivos da PR')} uses={s.uses.filter((u) => u.changed && !u.test)} /><Uses title={tr('Em testes')} uses={tests} />
    </article>
  );
}

function graphOf(symbols: ImpactSymbol[]) {
  const links = new Map<string, string[]>();
  for (const s of symbols) for (const path of new Set(outside(s).map((u) => u.path))) {
    const key = `${path}\n${s.path}`;
    links.set(key, [...(links.get(key) ?? []), s.name]);
  }
  // ponytail: os 30 vínculos mais fortes; acima disso o desenho deixa de ajudar e a lista abaixo é completa
  const top = [...links].sort((a, b) => b[1].length - a[1].length).slice(0, 30).map(([key, names]) => {
    const [from, to] = key.split('\n');
    return { from, to, label: names.length > 2 ? tr('{v0} e mais {v1}', { v0: names.slice(0, 2).join(', '), v1: names.length - 2 }) : names.join(', ') };
  });
  const changed = new Set(top.map((l) => l.to));
  const nodes = [...new Set(top.flatMap((l) => [l.from, l.to]))];
  return { nodes, changed, cut: links.size > 30, source: toMermaid(nodes.map((path) => ({ id: path, label: path.split('/').slice(-2).join('/'), cls: changed.has(path) ? 'modified' : 'unchanged' })), top, 'LR') };
}

export function Impact({ visible }: { visible: boolean }) {
  const pr = useApp((s) => s.pr)!;
  const { data: r, error } = useImpact();
  const { symbols, risky, graph } = useMemo(() => {
    const weight = (s: ImpactSymbol) => (s.isNew ? 0 : outside(s).length * (s.declaration ? 1000 : 1));
    const all = [...(r?.symbols ?? [])].sort((a, b) => weight(b) - weight(a));
    const used = all.filter((s) => !s.isNew && outside(s).length);
    return { symbols: all, risky: used, graph: graphOf(used) };
  }, [r]);
  if (pr.unavailable) return <Empty icon={CircleAlert} text={tr('O código não está disponível agora.')} />;
  if (error) return <Empty icon={CircleAlert} text={errorText(error)} />;
  if (!r) return <Loading text={tr('Procurando quem usa o que a PR alterou…')} />;
  if (!symbols.length && !r.removed.length) return <Empty icon={Waypoints} text={tr('A PR não altera funções, classes ou tipos que o app reconheça.')} />;
  const cited = r.removed.filter((x) => x.uses.length);
  return <>
    <p className="lead">{plural(r.total, tr('símbolo alterado ou criado'), tr('símbolos alterados ou criados'))}. <strong>{risky.length ? tr('{plural} em arquivos que a PR não altera.', { plural: plural(risky.length, tr('é usado'), tr('são usados')) }) : tr('Nenhum código fora da PR usa o que foi alterado.')}</strong></p>
    {cited.length > 0 && <section><h2>{tr('Removidos, mas ainda citados')}</h2><p className="muted">{tr('Busca por texto: pode ser outro símbolo com o mesmo nome.')}</p>
      <div className="cards">{cited.map((x) => <article key={x.path + x.name} className="card impact high"><div className="comment-head"><code>{x.name}</code><span className="muted">{tr('saiu de')}{' '}{x.path}</span></div><Uses title={tr('Citado em')} uses={x.uses} /></article>)}</div></section>}
    {risky.length > 0 && <section><h2>{tr('Quem depende do que mudou')}</h2><p className="legend"><span className="modified">{tr('Alterado na PR')}</span><span className="unchanged">{tr('Fora da PR')}</span></p>
      <Mermaid label={tr('Quem depende do que mudou')} source={graph.source} visible={visible} onNode={(i) => {
        const path = graph.nodes[i];
        if (graph.changed.has(path)) goTo(path);
        else push({ kind: 'file', loc: risky.flatMap(outside).find((u) => u.path === path)! });
      }}><p className="muted mt-2">{tr('Clique em um arquivo para abri-lo: os alterados, no diff; os de fora, no ponto que usa o que mudou.')}</p></Mermaid>{graph.cut && <p className="muted">{tr('Mostrando os 30 vínculos mais fortes.')}</p>}</section>}
    <section><h2>{tr('Símbolos')}</h2>{r.total > symbols.length && <p className="muted">{tr('Mostrando os primeiros')}{' '}{symbols.length}{' '}{tr('de')}{' '}{r.total}.</p>}<div className="cards">{symbols.map((s) => <SymbolCard key={`${s.path}:${s.line}:${s.name}`} s={s} />)}</div></section>
  </>;
}
