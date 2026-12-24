// Aba Telas: abre o resultado visual da PR, num ambiente publicado ou rodando o código dela nesta máquina.
import { Eye, Globe, Monitor, Play, Square } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isFront, routesOf } from '../../../shared/patch.ts';
import type { Apps, AppState, Screen } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText } from '@/lib/format';
import { prKey, qc } from '@/lib/queries';
import { showTab, useApp, useReview } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Prepare } from './Prepare';
import { FileLink, Rich } from './text';
import { Button } from './ui/button';
import { Input, Select } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const PHASE = { copying: tr('Preparando a cópia…'), starting: 'Iniciando…', running: tr('Rodando'), stopped: tr('Parado') };
const field = 'min-w-40 flex-1 font-mono text-[13px]';
interface Remembered { base?: string; cwd?: string; command?: string; suggested?: string; env?: boolean }
const storeKey = (repo: string) => `screens:${repo.toLowerCase()}`;
const remembered = (repo: string): Remembered => JSON.parse(localStorage.getItem(storeKey(repo)) ?? '{}');
const remember = (repo: string, values: Remembered) => localStorage.setItem(storeKey(repo), JSON.stringify({ ...remembered(repo), ...values }));

const APP_STATE = ['appState'];
// O estado do frontend que está rodando chega por aviso do motor.
api.on('appChanged', (next) => {
  const old = qc.getQueryData<AppState | null>(APP_STATE);
  qc.setQueryData(APP_STATE, next);
  if (!next.url || next.url === old?.url || next.id !== useApp.getState().pr?.id) return;
  useApp.setState({ base: null }); // o que acabou de subir vale mais que o endereço digitado antes
  toast(tr('O frontend da PR está no ar. Escolha uma tela para abrir.'));
});

type Open = (route: string, clicks: string[]) => Promise<void>;
function RouteRow({ initial, run }: { initial: string; run: (route: string) => Promise<void> }) {
  const [route, setRoute] = useState(initial);
  const button = useRef<HTMLDivElement>(null);
  return <div className="row" ref={button}><Input className={field} aria-label={tr('Caminho da tela')} spellCheck={false} value={route} onChange={(e) => setRoute(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && button.current!.querySelector('button')!.click()} /><Button variant="primary" run={() => run(route)}><Eye className="icon" />{tr('Abrir')}</Button></div>;
}
const ScreenCard = ({ s, open, base, width }: { s: Screen; open: Open; base: string; width: number }) => {
  const { name, route, clicks, look, files } = s;
  const known = useApp((st) => st.pr)!.files;
  return (
    <article className="card">
      <div className="comment-head"><Monitor className="icon" /><strong><Rich text={name} /></strong></div>
      {look && <p><Rich text={look} /></p>}
      <RouteRow initial={route} run={(r) => open(r, clicks)} />
      {clicks.length > 0 && <p className="muted">{tr('Depois de abrir, o Strig clica em')}{' '}{clicks.map((c, i) => <span key={i}>{i ? ' → ' : ''}<code>{c}</code></span>)}</p>}
      <div className="file-links">{files.filter((f) => known.some((x) => x.path === f)).map((f) => <FileLink key={f} path={f} />)}</div>
      <Prepare s={s} base={base} width={width} />
    </article>
  );
};

function RunLog({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null), atEnd = useRef(true);
  // acompanha o fim do log, a menos que a pessoa tenha rolado para cima
  useLayoutEffect(() => void (atEnd.current && (ref.current!.scrollTop = ref.current!.scrollHeight)), [text]);
  return <pre id="run-log" ref={ref} onScroll={(e) => (atEnd.current = e.currentTarget.scrollTop + e.currentTarget.clientHeight >= e.currentTarget.scrollHeight - 20)}>{text}</pre>;
}

function Runner({ apps, fork, state }: Apps & { state: AppState | null }) {
  const pr = useApp((s) => s.pr)!;
  const [old] = useState(() => remembered(pr.repo));
  const suggestion = (a: Apps['apps'][number]) => (old.cwd === a.cwd && old.suggested === a.command ? old.command! : a.command); // um comando editado só volta se a sugestão continua a mesma: com lockfile novo é preciso instalar
  const [app, setApp] = useState(apps.find((a) => a.cwd === old.cwd) ?? apps[0]);
  const [command, setCommand] = useState(app && suggestion(app)), [env, setEnv] = useState(old.env ?? true);
  if (!app) return <p className="muted">{tr('Nenhum frontend com script de desenvolvimento foi encontrado nos package.json. Rode o projeto por fora e informe o endereço acima.')}</p>;
  const last = state?.id === pr.id ? state : null, on = last && last.phase !== 'stopped';
  return <>
    <div className="row">
      {apps.length > 1 && <Select aria-label={tr('App')} value={app.cwd} onChange={(e) => {
        const next = apps.find((a) => a.cwd === e.target.value)!;
        setApp(next);
        setCommand(suggestion(next));
      }}>{apps.map((a) => <option key={a.cwd} value={a.cwd}>{a.name}</option>)}</Select>}
      <Input className={field} aria-label={tr('Comando')} spellCheck={false} value={command} onChange={(e) => setCommand(e.target.value)} />
      {!on && <Button id="run-app" run={async () => {
        if (!pr.local && !confirm(tr('Rodar o código desta PR na sua máquina?\n\n{command}\n\nEle roda com as permissões do seu usuário: pode ler seus arquivos e usar a rede.{v1} Só continue se confiar em quem a escreveu.', { command, v1: fork ? tr('\n\nATENÇÃO: a PR vem de um fork.') : '' }))) return;
        remember(pr.repo, { cwd: app.cwd, command, suggested: app.command, env });
        qc.setQueryData(APP_STATE, await api.startApp(pr.id, app.cwd, { command, env }));
      }}><Play className="icon" />{tr('Rodar')}</Button>}
      {on && <Button id="stop-app" run={() => api.stopApp()}><Square className="icon" />{tr('Parar')}</Button>}
      <span id="run-state" className="muted" role="status">{last && PHASE[last.phase] + (on && last.sha !== pr.sha ? tr(', numa versão anterior da PR') : '')}</span>
    </div>
    {app.env.length > 0 && <label><input type="checkbox" checked={env} onChange={(e) => setEnv(e.target.checked)} /><span>{' '}{tr('Copiar do clone:')}{' '}{app.env.join(', ')}</span></label>}
    <p className="muted">{app.ready ? tr('Usa uma cópia do node_modules do clone.') : tr('As bibliotecas da PR não são as instaladas no clone, então o comando as instala antes.')}{' '}{tr('Roda numa cópia temporária, apagada ao parar. O que o frontend chama (API, banco) precisa estar no ar.')}</p>
    <RunLog text={last?.log ?? ''} />
  </>;
}

// Os dados das telas e o endereço em que abri-las: o que a pessoa digitou, o que está rodando aqui, o publicado ou o da última vez.
export function useFront() {
  const pr = useApp((s) => s.pr)!, typed = useApp((s) => s.base);
  const { data: apps, error } = useQuery({ queryKey: prKey('apps'), queryFn: () => api.apps(pr.id), enabled: !pr.unavailable });
  const { data: state } = useQuery({ queryKey: APP_STATE, queryFn: () => api.appState() });
  const url = state?.id === pr.id && state.phase !== 'stopped' ? state.url : null;
  return { pr, apps, error, state, base: (typed ?? url ?? apps?.previews[0]?.url ?? remembered(pr.repo).base ?? '').trim() };
}
// Sem endereço, leva a quem resolve isso.
export function needBase() {
  showTab('screens');
  document.getElementById('screen-base')?.focus();
  toast(tr('Informe onde o frontend está rodando, ou rode o código da PR aqui.'), true);
}
export async function openScreen(base: string, route: string, clicks: string[], width: number) {
  if (!base) return needBase();
  const r = await api.openScreen(useApp.getState().pr!.id, { base, route, clicks, width });
  if (r.missed) toast(tr('A tela abriu, mas não encontrei "{missed}" para clicar. {v1} ele pedir login, entre pela janela da prévia e abra de novo.', { missed: r.missed, v1: r.moved ? tr('O site levou a {pathname}; se', { pathname: new URL(r.url).pathname }) : tr('Se') }), true);
  else if (r.moved) toast(tr('O site levou a {pathname}. Se ele pediu login, entre pela janela da prévia e abra de novo.', { pathname: new URL(r.url).pathname }), true);
}

const Muted = ({ children }: { children: ReactNode }) => <p className="muted">{children}</p>;
export function Screens() {
  const { pr, apps, error, state, base } = useFront();
  if (pr.unavailable) return <Muted>{tr('O código da PR não está disponível agora.')}</Muted>;
  if (error) return <p className="error">{errorText(error)}</p>;
  if (!apps || state === undefined) return <Muted>{tr('Procurando o frontend e os ambientes publicados…')}</Muted>;
  return <Found apps={apps} state={state} base={base} />;
}
function Found({ apps, state, base }: { apps: Apps; state: AppState | null; base: string }) {
  const pr = useApp((s) => s.pr)!, review = useReview();
  const [width, setWidth] = useState('0');
  const setBase = (next: string) => useApp.setState({ base: next });
  const open: Open = (route, clicks) => openScreen(base, route, clicks, Number(width));
  const screens = review?.screens ?? [], known = screens.map((s) => s.route.replace(/\/$/, ''));
  const guessed = routesOf(pr.files.filter((f) => f.status !== 'removed' && isFront(f.path)).map((f) => f.path)).filter((r) => !screens.some((s) => s.files.includes(r.file)) && !known.includes(r.route.replace(/\/$/, '')));
  return (
    <div id="screens-body">
      <section className="card"><h2>{tr('Onde abrir')}</h2>
        <div className="row">
          <label htmlFor="screen-base">{tr('Endereço')}</label><Input id="screen-base" className={field} spellCheck={false} placeholder="http://localhost:3000" value={base} onChange={(e) => {
            setBase(e.target.value);
            remember(pr.repo, { base: e.target.value.trim() });
          }} />
          <Select id="screen-width" aria-label={tr('Largura da prévia')} value={width} onChange={(e) => setWidth(e.target.value)}><option value="0">{tr('Largura da janela')}</option><option value="768">{tr('Tablet (768 px)')}</option><option value="390">{tr('Celular (390 px)')}</option></Select>
        </div>
        {apps.previews.length > 0 && <div className="row"><span className="muted">{tr('Publicados para este commit:')}</span>{apps.previews.map((p) => <Button key={p.url} title={p.url} onClick={() => setBase(p.url)}><Globe className="icon" />{p.name}</Button>)}</div>}
        <h3>{tr('Rodar o código da PR nesta máquina')}</h3><Runner {...apps} state={state} />
      </section>
      <section><h2>{tr('Telas que a PR altera (')}{screens.length + guessed.length})</h2>
        {!review?.screens && <Muted>{review ? tr('Esta análise é anterior à seção de telas. Analise de novo para o Claude indicar as telas, os modais e o que conferir.') : tr('Analise a PR para o Claude indicar as telas, os modais e o que conferir.')}</Muted>}
        <div className="cards">
          {screens.map((s) => <ScreenCard key={s.name + s.route} s={s} open={open} base={base} width={Number(width)} />)}
          {guessed.map((r) => <ScreenCard key={r.route} open={open} base={base} width={Number(width)} s={{ name: r.route, route: r.route, clicks: [], look: /\[/.test(r.route) ? tr('Rota deduzida do arquivo. Troque o que está entre colchetes por um valor real.') : tr('Rota deduzida do arquivo.'), files: [r.file] }} />)}
          <article className="card"><strong>{tr('Outra tela')}</strong><RouteRow initial="/" run={(r) => open(r, [])} /></article>
        </div>
      </section>
    </div>
  );
}
