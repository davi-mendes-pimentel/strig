// Prepara na base local o usuário e os dados que uma tela exige. Nada roda sem a pessoa ver o comando e aprovar.
import { Check, CircleAlert, DatabaseZap, Eye, LoaderCircle, MessageSquare, Play, RotateCcw, Square, Undo2, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Prep, PrepCommand, PrepOpened, PrepRound, PrepScreen as Screen } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { plural, stepText } from '@/lib/format';
import { prKey, qc, useSettings } from '@/lib/queries';
import { useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { needBase } from './Screens';
import { Chevron, FileLink, Rich } from './text';
import { Chip } from './ui/badge';
import { Button } from './ui/button';
import { Textarea } from './ui/field';

api.on('prepChanged', (id, prep) => {
  if (id !== useApp.getState().pr?.id) return;
  qc.setQueryData<Prep[]>(prKey('preps'), (old = []) => [...old.filter((p) => p.key !== prep.key), prep]);
});

const ORIGIN = { existing: 'Já existia', created: 'Criado agora', changed: 'Alterado' };
const STATE = { running: 'rodando…', ok: 'rodou', failed: 'falhou', undone: 'desfeito' };
const pending = (p: Prep) => [...(p.old ?? []), ...p.rounds.flatMap((r) => r.commands)].filter((c) => c.undo && c.state && c.state !== 'undone');

const Command = ({ c }: { c: PrepCommand }) => (
  <li className="prep-command">
    <div className="comment-head">
      <strong><Rich text={c.title} /></strong><Chip className={c.writes ? 'medium' : ''}>{c.writes ? 'Altera dados' : 'Só consulta'}</Chip>
      {c.state && <span className={`muted ${c.state === 'failed' ? 'error' : ''}`}>{c.state === 'running' && <LoaderCircle className="icon spin" />} {STATE[c.state]}</span>}
    </div>
    <pre>{c.command}</pre>
    {c.refused && <p className="error">O Strig não roda este comando: {c.refused}.</p>}
    {c.undo && <details><summary><Chevron />Como desfazer</summary><pre>{c.undo}</pre></details>}
    {c.output && <details><summary><Chevron />Saída</summary><pre>{c.output}</pre></details>}
  </li>
);
const Uses = ({ r }: { r: PrepRound }) => r.uses.length > 0 && (
  <table className="prep-uses"><caption>Dados usados</caption><thead><tr><th>O quê</th><th>Qual</th><th>Origem</th><th>Por quê</th></tr></thead>
    <tbody>{r.uses.map((u, i) => <tr key={i}><td>{u.what}</td><td><code>{u.value}</code></td><td><Chip className={u.origin === 'existing' ? '' : 'medium'}>{r.status === 'change' && u.origin !== 'existing' ? (u.origin === 'created' ? 'Será criado' : 'Será alterado') : ORIGIN[u.origin]}</Chip></td><td><Rich text={u.why} /></td></tr>)}</tbody></table>
);

// Dizer algo ao Claude: que dado usar, ou o que deu errado.
function Reply({ p, initial = '', label }: { p: Prep; initial?: string; label: string }) {
  const id = useApp((s) => s.pr)!.id, [text, setText] = useState(initial);
  return <div className="prep-reply"><Textarea rows={2} aria-label="Mensagem ao Claude" placeholder="Ex.: use o usuário ana@exemplo.com, ou um pedido já pago" value={text} onChange={(e) => setText(e.target.value)} /><Button disabled={!text.trim()} run={() => api.prepReply(id, p.key, text)}><MessageSquare className="icon" />{label}</Button></div>;
}

function Panel({ p, s, base, width }: { p: Prep; s: Screen; base: string; width: number }) {
  const id = useApp((st) => st.pr)!.id, step = useApp((st) => st.panelStep);
  const [opened, setOpened] = useState<PrepOpened>();
  const last = p.rounds.at(-1), past = p.rounds.slice(0, -1), undo = pending(p), busy = p.phase === 'thinking' || p.phase === 'running';
  const refused = last?.commands.some((c) => c.refused), writes = last?.commands.some((c) => c.writes);
  return (
    <div className="prep">
      {busy && <p className="row" role="status"><LoaderCircle className="icon spin" /><span>{p.phase === 'running' ? 'Rodando os comandos…' : `O Claude está lendo as regras ${s.kind ? 'deste cenário' : 'desta tela'}${step ? `: ${stepText(step)}` : '…'}`}</span><Button size="sm" onClick={() => api.prepCancel()}><Square className="icon" />Interromper</Button></p>}
      {p.phase === 'ready' && <p className="prep-state ok"><Check className="icon" /><strong>Cenário pronto</strong></p>}
      {p.phase === 'blocked' && <p className="prep-state bad"><CircleAlert className="icon" /><strong>Não deu para preparar</strong></p>}
      {p.phase === 'undone' && <p className="prep-state"><Undo2 className="icon" /><strong>Desfeito. A base não tem mais o que foi criado aqui.</strong></p>}
      {p.error && <p className="error">{p.error}</p>}
      {last && p.phase !== 'undone' && <>
        <p><Rich text={last.message} /></p>
        {last.database && <p className="muted">Banco: {last.database}</p>}
        <Uses r={last} />
        {p.phase === 'ready' && last.login.needed && <p className="prep-login"><strong>Login: </strong>{last.login.fields.map((f) => <span key={f.label}>{f.label} <code>{f.value}</code></span>)}</p>}
        {last.rules.length > 0 && <details><summary><Chevron />{plural(last.rules.length, `regra que ${s.kind ? 'este cenário' : 'esta tela'} exige`, `regras que ${s.kind ? 'este cenário' : 'esta tela'} exige`)}</summary><ul>{last.rules.map((r, i) => <li key={i}><Rich text={r.rule} /> {r.file && <FileLink path={r.file} line={r.line} />}</li>)}</ul></details>}
        {last.commands.length > 0 && <ol className="prep-commands">{last.commands.map((c, i) => <Command key={i} c={c} />)}</ol>}
      </>}
      {p.phase === 'waiting' && <>
        <div className="row">
          {!refused && <Button variant="primary" run={() => api.prepRun(id, p.key, p.rounds.length - 1)}><Play className="icon" />{writes ? 'Aprovar e alterar a base' : 'Aprovar e consultar'}</Button>}
          <span className="muted">{refused ? 'Peça outro caminho ao Claude.' : 'Roda na pasta do seu clone, e a saída vai para o Claude. Leia os comandos antes.'}</span>
        </div>
        <details open={refused}><summary><Chevron />Pedir outra coisa</summary><Reply p={p} label="Enviar" initial={refused ? 'O Strig recusou um comando. Use outro caminho.' : ''} /></details>
      </>}
      {p.phase === 'ready' && last?.route && <Button variant="primary" run={async () => {
        if (!base) return needBase();
        setOpened(undefined);
        const r = await api.prepOpen(id, p.key, { base, width });
        setOpened(r);
        if (!r.problem) toast(`${s.name}: aberta com o cenário.`);
      }}><Eye className="icon" />Abrir com este cenário</Button>}
      {opened?.problem && p.phase === 'ready' && <div className="prep-problem"><p className="error">{opened.problem}</p><p className="muted">Você pode mandar o erro e o texto da página ao Claude, para ele ajustar o cenário.</p><Reply key={opened.problem} p={p} label="Pedir ajuste" initial={`Ao abrir: ${opened.problem} Endereço: ${new URL(opened.url).pathname}\nTexto da página:\n${opened.text.trim().slice(0, 1500)}`} /></div>}
      {(p.phase === 'blocked' || p.phase === 'stopped') && <>
        {p.phase === 'stopped' && last && <Button run={() => api.prepReply(id, p.key, '')}><Play className="icon" />Continuar de onde parou</Button>}
        {last && <Reply p={p} label="Responder e tentar de novo" />}
      </>}
      {past.length > 0 && <details><summary><Chevron />{plural(past.length, 'rodada anterior', 'rodadas anteriores')}</summary>{past.map((r, i) => <div key={i} className="prep-past">{r.reply && <p className="muted">Você: {r.reply}</p>}<p><Rich text={r.message} /></p>{r.commands.length > 0 && <ol className="prep-commands">{r.commands.map((c, j) => <Command key={j} c={c} />)}</ol>}</div>)}</details>}
      {!busy && undo.length > 0 && <Button run={async () => {
        if (confirm(`Desfazer ${plural(undo.length, 'mudança', 'mudanças')} na base local?\n\n${[...undo].reverse().map((c) => c.undo).join('\n\n')}`)) await api.prepUndo(id, p.key);
      }}><Undo2 className="icon" />Desfazer {plural(undo.length, 'mudança', 'mudanças')}</Button>}
    </div>
  );
}

export function Prepare({ s, base, width }: { s: Screen; base: string; width: number }) {
  const pr = useApp((st) => st.pr)!, chosen = useApp((st) => st.model), settings = useSettings(), [closed, setClosed] = useState(false);
  const { data: preps = [] } = useQuery({ queryKey: prKey('preps'), queryFn: () => api.preps(pr.id) });
  const p = preps.find((x) => x.screen.name === s.name && x.screen.route === s.route);
  const busy = preps.some((x) => x.phase === 'thinking' || x.phase === 'running');
  return <>
    <div className="row">
      <Button className="prep-start" disabled={busy || !settings} title={`O Claude descobre que usuário, permissão e dados ${s.kind ? 'o cenário' : 'a tela'} exige e os procura na sua base local. Você aprova cada comando.`} run={async () => {
        setClosed(false);
        await api.prepStart(pr.id, s, chosen || settings!.models[0].id);
      }}>{p ? <RotateCcw className="icon" /> : <DatabaseZap className="icon" />}{p ? 'Preparar de novo' : 'Preparar o ambiente'}</Button>
      {p && <Button variant="link" onClick={() => setClosed(!closed)}>{closed ? <Eye className="icon" /> : <X className="icon" />}{closed ? 'Mostrar o cenário' : 'Ocultar o cenário'}</Button>}
    </div>
    {p && !closed && <Panel p={p} s={s} base={base} width={width} />}
  </>;
}
