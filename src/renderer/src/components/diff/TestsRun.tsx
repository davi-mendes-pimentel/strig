// Rodar os testes da PR, ou todos, numa cópia do código. O comando aparece antes e pode ser editado.
import { CircleCheck, CircleX, FlaskConical, Play, Square } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import type { TestProject, TestRun } from '../../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText } from '@/lib/format';
import { prKey, qc } from '@/lib/queries';
import { useApp } from '@/lib/store';
import { Input, Select } from '../ui/field';
import { Button } from '../ui/button';
import { tr } from '../../../../shared/i18n.ts';

const RUN = ['testRun'];
api.on('testsChanged', (run) => qc.setQueryData(RUN, run));
const PHASE = { copying: tr('Preparando a cópia…'), running: 'Rodando…' };

function Log({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null), atEnd = useRef(true);
  useLayoutEffect(() => void (atEnd.current && (ref.current!.scrollTop = ref.current!.scrollHeight)), [text]);
  return <pre id="tests-log" ref={ref} onScroll={(e) => (atEnd.current = e.currentTarget.scrollTop + e.currentTarget.clientHeight >= e.currentTarget.scrollHeight - 20)}>{text}</pre>;
}

function Runner({ projects }: { projects: TestProject[] }) {
  const pr = useApp((s) => s.pr)!;
  const [project, setProject] = useState(projects[0]), [scope, setScope] = useState<'pr' | 'all'>(projects[0].pr ? 'pr' : 'all');
  const [command, setCommand] = useState(projects[0].pr ?? projects[0].all), [env, setEnv] = useState(true);
  const { data: run } = useQuery({ queryKey: RUN, queryFn: () => api.testRun() });
  const last = run?.id === pr.id ? run : null, busy = last && (last.phase === 'copying' || last.phase === 'running');
  const choose = (p: TestProject, s: 'pr' | 'all') => {
    const next = s === 'pr' && p.pr ? 'pr' : 'all';
    setProject(p);
    setScope(next);
    setCommand(next === 'pr' ? p.pr! : p.all);
  };
  return <>
    <div className="row">
      {projects.length > 1 && <Select aria-label={tr('Projeto')} value={project.cwd + project.name} onChange={(e) => choose(projects.find((p) => p.cwd + p.name === e.target.value)!, scope)}>{projects.map((p) => <option key={p.cwd + p.name} value={p.cwd + p.name}>{p.name}</option>)}</Select>}
      <div className="segmented" role="group" aria-label={tr('Quais testes')}>
        <Button size="sm" aria-pressed={scope === 'pr'} disabled={!project.pr} title={project.pr ? tr('Só os arquivos de teste que a PR muda') : tr('A PR não muda testes deste projeto')} onClick={() => choose(project, 'pr')}>{tr('Testes da PR')}{project.tests ? ` (${project.tests})` : ''}</Button>
        <Button size="sm" aria-pressed={scope === 'all'} onClick={() => choose(project, 'all')}>{tr('Todos')}</Button>
      </div>
    </div>
    <div className="row">
      <Input className="min-w-40 flex-1 font-mono text-[13px]" aria-label={tr('Comando dos testes')} spellCheck={false} value={command} onChange={(e) => setCommand(e.target.value)} />
      {busy ? <Button id="stop-tests" run={() => api.stopTests()}><Square className="icon" />{tr('Interromper')}</Button>
        : <Button id="run-tests" variant="primary" disabled={!command.trim()} run={async () => {
          if (!pr.local && !confirm(tr('Rodar os testes desta PR na sua máquina?\n\n{command}\n\nO código da PR roda com as permissões do seu usuário: pode ler seus arquivos e usar a rede. Só continue se confiar em quem a escreveu.', { command }))) return;
          qc.setQueryData(RUN, await api.runTests(pr.id, project.cwd, scope, command, env));
        }}><Play className="icon" />{tr('Rodar')}</Button>}
      {last && <span id="tests-state" role="status" className={last.phase === 'done' ? (last.code === 0 ? 'ok' : 'bad') : 'muted'}>
        {last.phase === 'done' ? (last.code === 0 ? <><CircleCheck className="icon" />{' '}{tr('Passou')}</> : <><CircleX className="icon" />{' '}{tr('Falhou')}{last.code !== null && tr(' (código {code})', { code: last.code })}</>) : last.phase === 'stopped' ? tr('Interrompido') : PHASE[last.phase]}
        {last.sha !== pr.sha && tr(', numa versão anterior da PR')}
      </span>}
    </div>
    <label><input type="checkbox" checked={env} onChange={(e) => setEnv(e.target.checked)} /><span>{' '}{tr('Copiar os .env do clone')}</span></label>
    <p className="muted">{tr('Roda numa cópia temporária da PR, com as bibliotecas instaladas no seu clone, e a apaga no fim. Se a PR mudou as dependências, o comando as instala antes. O que os testes usam de fora, como banco ou serviços, precisa estar no ar.')}</p>
    {last && <Log text={last.log} />}
  </>;
}

export function TestsRun() {
  const pr = useApp((s) => s.pr)!;
  const { data, error } = useQuery({ queryKey: prKey('testProjects'), queryFn: () => api.testProjects(pr.id), enabled: !pr.unavailable });
  if (pr.unavailable) return null;
  return (
    <section className="card tests-run">
      <h2><FlaskConical className="icon" />{' '}{tr('Rodar testes')}</h2>
      {error ? <p className="error">{errorText(error)}</p> : !data ? <p className="muted">{tr('Procurando os testes do repositório…')}</p>
        : data.length ? <Runner key={pr.id} projects={data} /> : <p className="muted">{tr('Nenhum projeto com testes reconhecido (npm, pytest, Go, Cargo, PHPUnit, Pest, RSpec, Maven ou Gradle).')}</p>}
    </section>
  );
}
