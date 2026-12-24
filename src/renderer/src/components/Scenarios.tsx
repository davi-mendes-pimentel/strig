// Aba Cenários: o que testar para dar a PR por verificada, por funcionalidade. O Claude levanta; a pessoa marca o que passou.
import { Check, ClipboardList, FlaskConical, LoaderCircle, RotateCcw, Square, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Scenario, Scenarios as Found } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, errorText, plural, stepText } from '@/lib/format';
import { exploreNow, modelNow, prKey, qc, useSettings } from '@/lib/queries';
import { updateWork, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Prepare } from './Prepare';
import { useFront } from './Screens';
import { Empty, FileLink, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { Button } from './ui/button';
import { tr } from '../../../shared/i18n.ts';

const KIND = { main: tr('Caminho principal'), edge: tr('Caso de borda'), error: tr('Erro'), permission: tr('Permissão'), regression: tr('Regressão') };
const HOW = { screen: tr('Tela'), api: 'API', command: tr('Comando'), job: tr('Job'), test: tr('Teste'), other: tr('Outro') };
const PRIORITY = { high: tr('Alta'), medium: tr('Média'), low: tr('Baixa') };
type Mark = 'passed' | 'failed';

export const useScenarios = () => {
  const pr = useApp((s) => s.pr)!;
  return useQuery({ queryKey: prKey('scenarios'), queryFn: () => api.scenarios(pr.id), enabled: !pr.unavailable });
};
const mark = (id: string, value: Mark | null) => updateWork((w) => {
  const { [id]: _, ...tested } = w.tested ?? {};
  return { ...w, tested: value ? { ...tested, [id]: value } : tested };
});

function Card({ s, base }: { s: Scenario; base: string }) {
  const result = useApp((st) => st.work.tested?.[s.id]), known = useApp((st) => st.pr)!.files;
  const toggle = (value: Mark) => mark(s.id, result === value ? null : value);
  return (
    <article className={`card scenario ${result ?? ''}`}>
      <div className="comment-head">
        <strong><Rich text={s.title} /></strong><Chip>{KIND[s.kind] ?? s.kind}</Chip><Tag className={s.priority}>{tr('Prioridade')}{' '}{PRIORITY[s.priority]?.toLowerCase() ?? s.priority}</Tag>
        <span className="spacer" />
        <div className="segmented" role="group" aria-label={tr('Resultado do teste')}>
          <Button size="sm" aria-pressed={result === 'passed'} onClick={() => toggle('passed')}><Check className="icon" />{tr('Passou')}</Button>
          <Button size="sm" aria-pressed={result === 'failed'} onClick={() => toggle('failed')}><X className="icon" />{tr('Falhou')}</Button>
        </div>
      </div>
      <dl className="scenario-parts">
        <dt>{tr('Dado que')}</dt><dd><Rich text={s.given} /></dd>
        {s.steps.length > 0 && <><dt>{tr('Quando')}</dt><dd><ol>{s.steps.map((t, i) => <li key={i}><Rich text={t} /></li>)}</ol></dd></>}
        <dt>{tr('Então')}</dt><dd><Rich text={s.expected} /></dd>
        {s.entry && <><dt>{HOW[s.how] ?? tr('Por onde')}</dt><dd><code>{s.entry}</code></dd></>}
        <dt>{tr('Teste automático')}</dt><dd>{s.covered ? <FileLink path={s.covered} /> : <span className="muted">{tr('Nenhum cobre este cenário')}</span>}</dd>
      </dl>
      <div className="file-links">{s.files.filter((f) => known.some((x) => x.path === f)).map((f) => <FileLink key={f} path={f} />)}</div>
      <Prepare s={{ kind: 'scenario', name: s.title, route: s.how === 'screen' && s.entry.startsWith('/') ? s.entry : '', clicks: [], look: tr('Dado que: {given}\nQuando: {v1}\nEntão: {expected}', { given: s.given, v1: s.steps.join(' → '), expected: s.expected }), files: s.files }} base={base} width={0} />
    </article>
  );
}

function List({ found }: { found: Found }) {
  const { base } = useFront(), tested = useApp((s) => s.work.tested) ?? {};
  const done = found.scenarios.filter((s) => tested[s.id]), failed = done.filter((s) => tested[s.id] === 'failed');
  const groups = Object.entries(Object.groupBy(found.scenarios, (s) => s.feature));
  return <>
    <p className="lead"><Rich text={found.summary} /></p>
    <p className="row"><progress max={found.scenarios.length || 1} value={done.length} aria-label={tr('Cenários testados')} /><span className="muted">{done.length}{' '}{tr('de')}{' '}{plural(found.scenarios.length, tr('cenário testado'), tr('cenários testados'))}{failed.length > 0 && tr(', {length} com falha', { length: failed.length })}</span></p>
    {groups.map(([feature, list]) => <section key={feature}><h2><Rich text={feature} /> ({list!.length})</h2><div className="cards">{list!.map((s) => <Card key={s.id} s={s} base={base} />)}</div></section>)}
  </>;
}

export function Scenarios() {
  const pr = useApp((s) => s.pr)!, settings = useSettings(), { data, error, isPending } = useScenarios();
  const [running, setRunning] = useState(false), [step, setStep] = useState<{ tool: string; on: string } | null>(null);
  useEffect(() => api.on('scenarioProgress', setStep), []);
  if (pr.unavailable) return <p className="muted">{tr('O código da PR não está disponível agora.')}</p>;
  const find = async () => {
    setRunning(true);
    setStep(null);
    try {
      qc.setQueryData(prKey('scenarios'), await api.findScenarios(pr.id, modelNow(), exploreNow()));
    } catch (e) {
      toast(errorText(e), errorText(e) !== 'Cancelado.');
    } finally {
      setRunning(false);
    }
  };
  return (
    <div id="scenarios-body">
      <section className="card">
        <div className="row">
          <Button variant={data ? 'default' : 'primary'} disabled={running || !settings} title={tr('Usa o modelo escolhido na aba Análise. Os resultados marcados continuam nos cenários que se mantêm')} run={find}>{data ? <RotateCcw className="icon" /> : <ClipboardList className="icon" />}{data ? tr('Levantar de novo') : tr('Levantar cenários')}</Button>
          {running && <><span className="muted" role="status"><LoaderCircle className="icon spin" />{' '}{tr('O Claude está lendo a PR')}{step ? `: ${stepText(step)}` : '…'}</span><Button size="sm" onClick={() => api.cancelScenarios()}><Square className="icon" />{tr('Interromper')}</Button></>}
          {data && !running && <span className="muted">{tr('Levantados')}{' '}{ago(data.date)}{data.sha !== pr.sha && tr(', numa versão anterior da PR')}</span>}
        </div>
        <p className="muted">{tr('O Claude lista o que exercitar para dar a PR por testada: caminho principal, bordas, erros, permissões e regressões, de APIs, regras, jobs e telas. Em cada cenário, "Preparar o ambiente" monta os dados na sua base local.')}</p>
      </section>
      {error ? <Empty icon={FlaskConical} text={errorText(error)} /> : data ? <List found={data} /> : !isPending && !running && <Empty icon={ClipboardList} text={tr('Nenhum cenário levantado para esta PR ainda.')} />}
    </div>
  );
}
