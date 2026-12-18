// Painel lateral: arquivo, usos, explicação, pesquisa, conversa, checks e histórico, com botão Voltar.
import { ArrowLeft, CircleAlert, File as FileIcon, Globe, History, ListChecks, Locate, MessageCircleQuestionMark, Package, ScrollText, Sparkles, TextSearch, TriangleAlert, X } from 'lucide-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { memo, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prUrl } from '../../../../shared/repo.ts';
import type { Check, Ref, Spot, Usage } from '../../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, errorText, nf, plural, tokens } from '@/lib/format';
import { languageOf } from '@/lib/highlight';
import { inspectClick } from '@/lib/inspect';
import { hostName, modelNow } from '@/lib/queries';
import { closePanel, goTo, panelBack, type Panel as Entry, patchPanel, push, useApp } from '@/lib/store';
import { Banner, Chevron, CodeText, Empty, Loading, Rich } from '../text';
import { Chip, Count, Tag } from '../ui/badge';
import { Button, IconButton } from '../ui/button';
import { Textarea } from '../ui/field';
import { Chat } from './Chat';
import { CheckList, CheckLog } from './Checks';
import { tr } from '../../../../shared/i18n.ts';

export type Of<K extends Entry['kind']> = Extract<Entry, { kind: K }>;
const fileName = (loc: { label?: string; path?: string; external?: string }) => loc.label ?? loc.path ?? loc.external ?? '';
const PathText = ({ loc }: { loc: Parameters<typeof fileName>[0] }) => <span className="file-path" title={loc.external ?? loc.path}><bdi>{fileName(loc)}</bdi></span>;

const Title = ({ entry: e }: { entry: Entry }) => {
  switch (e.kind) {
    case 'file': return <>{e.loc.external ? <Package className="icon" /> : <FileIcon className="icon" />}<PathText loc={e.loc} />{e.loc.external ? <Chip>{tr('Biblioteca')}</Chip> : e.loc.changed && <Chip className="info">{tr('Alterado na PR')}</Chip>}</>;
    case 'references': return <><TextSearch className="icon" />{tr('Usos de')}{' '}<code>{e.loc.word}</code></>;
    case 'definitions': return <><Locate className="icon" />{tr('Definições de')}{' '}<code>{e.loc.word}</code></>;
    case 'explanation': return <><Sparkles className="icon" />{e.loc.word ? <code>{e.loc.word}</code> : e.loc.start === e.loc.end ? `linha ${e.loc.start}` : `linhas ${e.loc.start} a ${e.loc.end}`}</>;
    case 'topic': return <><Globe className="icon" />{tr('Pesquisar esta abordagem')}</>;
    case 'research': return <><Globe className="icon" />{tr('Pesquisa')}</>;
    case 'chat': return <><MessageCircleQuestionMark className="icon" />{tr('Conversar sobre a PR')}</>;
    case 'checks': return <><ListChecks className="icon" />{tr('Checks')}</>;
    case 'log': return <><ScrollText className="icon" />{e.check.name}</>;
    case 'failure': return <><Sparkles className="icon" />{tr('Falha em')}{' '}{e.check.name}</>;
    case 'history': {
      const start = e.loc.start ?? e.loc.line, end = e.loc.end ?? e.loc.line;
      return <><History className="icon" />{tr('Histórico da')}{end > start ? `s linhas ${start} a ${end}` : ` linha ${start}`}</>;
    }
  }
};
const Body = ({ entry: e }: { entry: Entry }) => {
  switch (e.kind) {
    case 'file': return <SourceFile entry={e} />;
    case 'references': return <References entry={e} />;
    case 'definitions': return <Scrolled entry={e}><div className="pad">{e.found.guessed && <p className="muted">{tr('Achadas por texto: podem ser de outro símbolo com o mesmo nome.')}</p>}<RefList items={e.found.definitions} /></div></Scrolled>;
    case 'explanation': return <Explain entry={e} />;
    case 'topic': return <TopicForm entry={e} />;
    case 'research': return <Researched entry={e} />;
    case 'chat': return <Chat entry={e} />;
    case 'checks': return <CheckList entry={e} />;
    case 'log': return <CheckLog entry={e} />;
    case 'failure': return <Failed entry={e} check={e.check} />;
    case 'history': return <Blame entry={e} />;
  }
};

export function Panel() {
  const entry = useApp((s) => s.panel.at(-1)), more = useApp((s) => s.panel.length > 1);
  const ref = useRef<HTMLElement>(null);
  // a conversa põe o foco no próprio campo
  useLayoutEffect(() => void (entry && entry.kind !== 'chat' && ref.current?.focus({ preventScroll: true })), [entry?.id]);
  if (!entry) return null;
  return (
    <aside id="code-panel" ref={ref} aria-label={tr('Código')} tabIndex={-1}>
      <header>
        <IconButton id="code-back" label={tr('Voltar')} disabled={!more} onClick={panelBack}><ArrowLeft className="icon" /></IconButton>
        <span id="code-title"><Title entry={entry} /></span><span className="spacer" />
        <IconButton id="code-close" label={tr('Fechar')} title={tr('Fechar (Esc)')} onClick={closePanel}><X className="icon" /></IconButton>
      </header>
      <div id="code-body" key={entry.id} onClick={inspectClick}><Body entry={entry} /></div>
    </aside>
  );
}

// ---------- Peças ----------
const body = () => document.getElementById('code-body')!;
// Ao voltar para uma tela, ela reaparece na mesma rolagem.
export function Scrolled({ entry, children }: { entry: Entry; children: ReactNode }) {
  useLayoutEffect(() => void (body().scrollTop = entry.top ?? 0), []);
  return children;
}
// Busca os dados da tela. Voltar não busca de novo: uma explicação do Claude já paga continua lá.
export function Fetched<T>({ entry, text, load, cancel, children }: { entry: Entry; text: string; load: () => Promise<T>; cancel?: boolean; children: (data: T) => ReactNode }) {
  const { data, error } = useQuery({ queryKey: ['panel', entry.id], queryFn: load });
  if (error) return <Empty icon={CircleAlert} text={errorText(error)} />;
  if (data === undefined) return <Loading text={text}>{cancel && <Button onClick={closePanel}>{tr('Cancelar')}</Button>}</Loading>;
  return children(data);
}
export const UsageNote = ({ u }: { u: Usage }) => <p className="muted">{u.model} · {tokens(u)}</p>;
const Bullets = ({ items }: { items: string[] }) => <ul>{items.map((t) => <li key={t}><Rich text={t} /></li>)}</ul>;
// Um arquivo da PR abre no diff; os demais, no painel.
export function Refs({ list }: { list: Ref[] }) {
  const files = useApp((s) => s.pr)!.files;
  return list.length > 0 && <ul className="refs">{list.map((r, i) => <li key={i}><Button variant="link" className="path" onClick={() => (files.some((f) => f.path === r.file) ? goTo(r.file, r.line) : push({ kind: 'file', loc: { path: r.file, line: r.line ?? 1 } }))}>{r.line ? `${r.file}:${r.line}` : r.file}</Button> <Rich text={r.why} /></li>)}</ul>;
}

// ---------- Arquivo ----------
const LINE = 20; // altura de .src-line; linhas sem quebra permitem desenhar só o que está à vista
const CHUNK = 100;
const Chunk = memo(function Chunk({ lines, from, target, language }: { lines: string[]; from: number; target: number; language: string | null }) {
  const ref = useRef<HTMLDivElement>(null), [shown, setShown] = useState(false);
  const own = lines.slice(from, from + CHUNK);
  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      setShown(true);
      observer.disconnect();
    }, { root: body(), rootMargin: '600px' });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="src-chunk" style={{ top: from * LINE, height: own.length * LINE }}>
      {shown && own.map((text, i) => <div key={i} className={`src-line ${from + i + 1 === target ? 'target' : ''}`} data-side="RIGHT" data-line={from + i + 1}><span className="num">{from + i + 1}</span><CodeText text={text} language={language} /></div>)}
    </div>
  );
});
function SourceFile({ entry }: { entry: Of<'file'> }) {
  const pr = useApp((s) => s.pr)!, { loc } = entry;
  return (
    <Fetched entry={entry} text="Abrindo…" load={async () => {
      const text = await api.readCode(pr.id, loc);
      if (text == null) throw new Error(tr('O conteúdo deste arquivo não está disponível.'));
      return text.replace(/\n$/, '').split(/\r?\n/);
    }}>{(lines) => <Source entry={entry} lines={lines} />}</Fetched>
  );
}
function Source({ entry: { loc, top }, lines }: { entry: Of<'file'>; lines: string[] }) {
  const language = languageOf(fileName(loc));
  useLayoutEffect(() => void (body().scrollTop = top ?? (loc.line - 1) * LINE - body().clientHeight / 3), []);
  return <div className="src" data-path={loc.path} data-external={loc.external} style={{ height: lines.length * LINE + 200 }}>{Array.from({ length: Math.ceil(lines.length / CHUNK) }, (_, i) => <Chunk key={i} lines={lines} from={i * CHUNK} target={loc.line} language={language} />)}</div>;
}

// ---------- Usos ----------
function RefList({ items }: { items: Spot[] }) {
  return [...Map.groupBy(items, fileName)].map(([name, refs]) => (
    <details key={name} className="ref-file" open>
      <summary><Chevron />{refs[0].external ? <Package className="icon" /> : <FileIcon className="icon" />}<span>{name}</span>{refs[0].changed && <Chip className="info">{tr('Alterado na PR')}</Chip>}<Count>{refs.length}</Count></summary>
      {refs.map((r, i) => <button key={i} className="ref" onClick={(e) => {
        e.stopPropagation();
        push({ kind: 'file', loc: r });
      }}><span className="num">{r.line}</span><CodeText text={r.text.trim().slice(0, 300)} language={languageOf(name)} /></button>)}
    </details>
  ));
}
function References({ entry }: { entry: Of<'references'> }) {
  const pr = useApp((s) => s.pr)!;
  const cut = (n: number, list: Spot[]) => n > list.length && <p className="muted">{tr('Mostrando')}{' '}{list.length}{' '}{tr('de')}{' '}{nf.format(n)}.</p>;
  return (
    <Fetched entry={entry} text={tr('Procurando usos…')} load={() => api.references(pr.id, entry.loc)}>{({ source, total, items, others, othersTotal }) => (
      <Scrolled entry={entry}><div className="pad">
        {source && <h3>{plural(total, tr('uso confirmado'), tr('usos confirmados'))}{' '}{tr('pelo servidor de')}{' '}{source}</h3>}<RefList items={items} />{cut(total, items)}
        {othersTotal > 0 && <><h3>{plural(othersTotal, tr('ocorrência'), tr('ocorrências'))}{' '}{tr('do texto')}{source ? tr(' em outros lugares') : ''}</h3><p className="muted">{tr('Achadas por texto: podem incluir outro símbolo com o mesmo nome.')}</p></>}<RefList items={others} />{cut(othersTotal, others)}
        {!total && !othersTotal && <Empty icon={TextSearch} text={tr('Nenhum uso encontrado nesta versão do código.')} />}
      </div></Scrolled>
    )}</Fetched>
  );
}

// ---------- Claude ----------
function Explain({ entry }: { entry: Of<'explanation'> }) {
  const pr = useApp((s) => s.pr)!, { loc } = entry;
  return (
    <Fetched entry={entry} cancel text={tr('O Claude está lendo o código e seus usos…')} load={() => api.explain(pr.id, loc, modelNow())}>{(r) => (
      <Scrolled entry={entry}><div className="pad explain">
        <p className="muted"><PathText loc={loc} />:{loc.line}</p><p><Rich text={r.what} /></p>
        {r.steps.length > 0 && <><h3>{tr('Como funciona')}</h3><ol>{r.steps.map((t) => <li key={t}><Rich text={t} /></li>)}</ol></>}
        <h3>{tr('Onde é importante')}{' '}<Tag className={r.importance}>{{ low: tr('Baixa'), medium: tr('Média'), high: tr('Alta') }[r.importance]}</Tag></h3><p><Rich text={r.why} /></p>
        {r.uses.length > 0 && <ul>{r.uses.map((u, i) => <li key={i}><Button variant="link" className="path" onClick={() => push({ kind: 'file', loc: { path: u.file, line: u.line } })}>{u.file}:{u.line}</Button><br /><Rich text={u.role} /></li>)}</ul>}
        <h3>{tr('O que esta PR muda')}</h3><p><Rich text={r.pr_effect} /></p>
        {r.watch.length > 0 && <><h3>{tr('O que verificar')}</h3><Bullets items={r.watch} /></>}
        <UsageNote u={r.usage} />
      </div></Scrolled>
    )}</Fetched>
  );
}

// Passo 1: o Claude lê o código, sem acesso à web, e propõe um tema. Passo 2: só o texto aprovado aqui é pesquisado.
function TopicForm({ entry }: { entry: Of<'topic'> }) {
  const pr = useApp((s) => s.pr)!;
  return (
    <Fetched entry={entry} cancel text={tr('O Claude está identificando a abordagem. Nada vai para a web ainda…')} load={() => api.topic(pr.id, entry.loc, modelNow())}>{(r) => (
      <Scrolled entry={entry}><div className="pad explain"><h3>{r.approach}</h3><p><Rich text={r.here} /></p>
        <h3>{tr('O que será pesquisado')}</h3><p className="muted">{tr('Só este texto sai para a web. O código não é enviado à busca. Edite à vontade.')}</p>
        <TopicText entry={entry} text={entry.text ?? r.topic} />
      </div></Scrolled>
    )}</Fetched>
  );
}
function TopicText({ entry, text }: { entry: Of<'topic'>; text: string }) {
  const pr = useApp((s) => s.pr)!;
  const { data: names } = useQuery({ queryKey: ['panel', entry.id, 'leaks', text], queryFn: () => api.leaks(pr.id, entry.loc, text), placeholderData: keepPreviousData });
  return <>
    <Textarea rows={4} aria-label={tr('O que será pesquisado')} value={text} onChange={(e) => patchPanel(entry.id, { text: e.target.value })} />
    {!!names?.length && <Banner text icon={TriangleAlert}>{tr('Estes nomes aparecem no código:')}{' '}{names.join(', ')}{tr('. Se não forem públicos, tire-os antes de pesquisar.')}</Banner>}
    <div className="row"><Button variant="primary" onClick={() => text.trim() && push({ kind: 'research', topic: text.trim() })}><Globe className="icon" />{tr('Pesquisar na web')}</Button></div>
  </>;
}
function Researched({ entry }: { entry: Of<'research'> }) {
  const pr = useApp((s) => s.pr)!;
  return (
    <Fetched entry={entry} cancel text={tr('O Claude está pesquisando na web…')} load={() => api.research(pr.id, entry.topic, modelNow())}>{(r) => (
      <Scrolled entry={entry}><div className="pad explain"><p className="muted">{entry.topic}</p><p><Rich text={r.explanation} /></p>
        <h3>{tr('Quando é uma boa escolha')}</h3><p><Rich text={r.fits} /></p>
        {r.tradeoffs.length > 0 && <><h3>{tr('Custos e erros comuns')}</h3><Bullets items={r.tradeoffs} /></>}
        {r.alternatives.length > 0 && <><h3>{tr('Alternativas')}</h3><ul>{r.alternatives.map((a) => <li key={a.name}><strong>{a.name}: </strong><Rich text={a.when} /></li>)}</ul></>}
        <h3>{tr('Fontes')}</h3>{r.sources.length ? <ul>{r.sources.map((x) => <li key={x.url}><a href={x.url} target="_blank">{x.title}</a><div className="muted path">{new URL(x.url).hostname}</div></li>)}</ul> : <p className="muted">{tr('A resposta não citou páginas que tenham vindo da busca. Trate-a com cautela.')}</p>}
        <p className="muted">{tr('Buscas feitas:')}{' '}{r.searches.map((q) => `"${q}"`).join(', ') || tr('nenhuma')}</p><UsageNote u={r.usage} />
      </div></Scrolled>
    )}</Fetched>
  );
}
const RELATED = { yes: ['high', tr('Causada por esta PR')], no: ['low', tr('Não parece causada por esta PR')], unclear: ['medium', tr('Causa incerta')] };
function Failed({ entry, check }: { entry: Entry; check: Check }) {
  const pr = useApp((s) => s.pr)!;
  return (
    <Fetched entry={entry} cancel text={tr('O Claude está lendo o log…')} load={() => api.explainCheck(pr.id, check.job!, check.name, modelNow())}>{(r) => (
      <Scrolled entry={entry}><div className="pad explain"><p><Tag className={RELATED[r.related][0]}>{RELATED[r.related][1]}</Tag></p><p><Rich text={r.cause} /></p>
        <h3>{tr('O que indica isso')}</h3><p><Rich text={r.why} /></p><h3>{tr('Como resolver')}</h3><p><Rich text={r.fix} /></p><Refs list={r.refs} /><UsageNote u={r.usage} />
      </div></Scrolled>
    )}</Fetched>
  );
}

// ---------- Histórico ----------
const prNumber = (title: string) => [/\(#(\d+)\)/, /^Merge pull request #(\d+)/, /\(pull request #(\d+)\)/].map((re) => re.exec(title)?.[1]).find(Boolean);
function Blame({ entry }: { entry: Of<'history'> }) {
  const pr = useApp((s) => s.pr)!;
  return (
    <Fetched entry={entry} text={tr('Consultando o git…')} load={() => api.history(pr.id, entry.loc)}>{(commits) => (
      <Scrolled entry={entry}><div className="pad explain"><p className="path muted">{entry.loc.path}</p>{commits.map((c) => {
        const number = prNumber(c.title);
        return (
          <article key={c.sha} className="card"><div className="comment-head"><strong>{c.title}</strong>{c.inPr && <Chip className="info">{tr('Desta PR')}</Chip>}</div>
            <p className="muted">{c.author}, {ago(c.date)} · {plural(c.lines.length, tr('linha'), tr('linhas'))}{' '}{tr('deste trecho')}</p>{c.body && <p className="plain">{c.body}</p>}
            <div className="row">{c.url ? <a href={c.url} target="_blank">{c.sha.slice(0, 7)}</a> : <span className="muted">{pr.local && c.sha === pr.sha ? tr('ainda sem commit') : tr('{v0}, só nesta máquina', { v0: c.sha.slice(0, 7) })}</span>}{number && <a href={prUrl(pr.repo, number)} target="_blank">{tr('PR #')}{number}</a>}</div>
          </article>
        );
      })}</div></Scrolled>
    )}</Fetched>
  );
}
