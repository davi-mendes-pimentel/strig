import { CircleCheck, CircleX, Clock, ExternalLink, ListChecks, ScrollText, Sparkles, TriangleAlert } from 'lucide-react';
import { useLayoutEffect } from 'react';
import type { Log } from '../../../../shared/types.ts';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { hostName } from '@/lib/queries';
import { goTo, push, useApp } from '@/lib/store';
import { Banner, Empty } from '../text';
import { Button } from '../ui/button';
import { Fetched, type Of, Scrolled } from './Panel';
import { tr } from '../../../../shared/i18n.ts';

const RESULT = { bad: [CircleX, 'bad'], pending: [Clock, 'warn'], ok: [CircleCheck, 'ok'] } as const;
export function CheckList({ entry }: { entry: Of<'checks'> }) {
  const pr = useApp((s) => s.pr)!;
  return (
    <Fetched entry={entry} text={tr('Consultando o {hostName}…', { hostName: hostName(pr.repo) })} load={() => api.checks(pr.id)}>{(r) => (
      <Scrolled entry={entry}><div className="pad explain">
        {r.sha && r.sha !== pr.sha && <Banner text icon={TriangleAlert}>{tr('Estes checks são de um commit mais novo que o aberto aqui.')}</Banner>}
        {r.total > r.items.length && <p className="muted">{tr('Mostrando')}{' '}{r.items.length}{' '}{tr('de')}{' '}{r.total}.</p>}
        {!r.items.length && <Empty icon={ListChecks} text={tr('Esta PR não tem checks.')} />}
        {r.items.map((c, i) => {
          const [Icon, cls] = RESULT[c.result];
          return (
            <article key={i} className="check-row"><Icon className={`icon ${cls}`} />
              <div><strong>{c.name}</strong>{(c.text || c.skipped) && <p className="muted">{c.skipped ? tr('Pulado') : c.text}</p>}
                {c.result === 'bad' && c.notes.length > 0 && <ul>{c.notes.map((n, j) => <li key={j}>{pr.files.some((f) => f.path === n.path) && <Button variant="link" className="path" onClick={() => goTo(n.path, n.line)}>{n.line ? `${n.path}:${n.line}` : n.path}</Button>} {n.message.slice(0, 500)}</li>)}</ul>}</div>
              <span className="spacer" />
              {c.job != null && c.result !== 'pending' && !c.skipped && <Button onClick={() => push({ kind: 'log', check: c })}><ScrollText className="icon" />{tr('Ver log')}</Button>}
              {c.url && <Button asChild variant="icon"><a href={c.url} target="_blank" title={tr('Abrir no navegador')} aria-label={tr('Abrir {name} no navegador', { name: c.name })}><ExternalLink className="icon" /></a></Button>}
            </article>
          );
        })}
      </div></Scrolled>
    )}</Fetched>
  );
}

const PREFIX: Record<string, string> = { error: 'Erro: ', warning: 'Aviso: ', group: '▸ ', endgroup: '' };
export function CheckLog({ entry }: { entry: Of<'log'> }) {
  const pr = useApp((s) => s.pr)!;
  return <Fetched entry={entry} text={tr('Baixando o log…')} load={() => api.checkLog(pr.id, entry.check.job!)}>{(log) => <LogText entry={entry} log={log} />}</Fetched>;
}
function LogText({ entry: { check, top }, log: { lines, focus, cut } }: { entry: Of<'log'>; log: Log }) {
  const pr = useApp((s) => s.pr)!, bad = check.result === 'bad';
  useLayoutEffect(() => {
    if (top != null) document.getElementById('code-body')!.scrollTop = top;
    else document.querySelector('.log')?.children[bad ? focus : 0]?.scrollIntoView({ block: 'center' });
  }, []);
  return <>
    <div className="log-bar row">
      {bad && <Button variant="primary" title={tr('Envia ao Claude o trecho do log em volta do erro e o diff')} onClick={() => push({ kind: 'failure', check })}><Sparkles className="icon" />{tr('Explicar a falha')}</Button>}
      {cut > 0 && <span className="muted">{plural(cut, 'linha', 'linhas')}{' '}{tr('fora deste trecho. O log inteiro está no')}{' '}{hostName(pr.repo)}.</span>}
    </div>
    <div className="log">{lines.map((text, i) => <div key={i} className={`log-line ${text.startsWith('##[error]') ? 'bad' : ''} ${i === focus && bad ? 'target' : ''}`}>{text.replace(/^##\[(\w+)\]/, (_, t) => PREFIX[t] ?? '')}</div>)}</div>
  </>;
}
