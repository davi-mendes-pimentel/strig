import { Boxes, CircleCheck, FlaskConical, GitCommitHorizontal, GraduationCap, ShieldAlert, Sparkles, Split, TabletSmartphone, Target, Workflow } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useMemo, useState } from 'react';
import { toMermaid } from '../../../shared/graph.ts';
import { isTest } from '../../../shared/patch.ts';
import type { FindingKind, Flow, Review, ReviewUpdate, SavedReview, Settings } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, LABELS, nf, plural, tokens, usd } from '@/lib/format';
import { prKey, useDomains, useLessons, useSettings } from '@/lib/queries';
import { analyze, openDialog, setExplore, setRange, showGoal, showTab, useApp } from '@/lib/store';
import { FindingCard, ofKind, Snippet } from './Evidence';
import { Mermaid } from './Mermaid';
import { Banner, Chevron, CommitList, Empty, FileLink, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { Button } from './ui/button';
import { Select } from './ui/field';

// ---------- O que pedir ao Claude ----------
async function estimate(settings: Settings, model: string, full: boolean, onlyNew: boolean, explore: boolean) {
  if (!settings.useApi && !settings.claude?.loggedIn) return 'Conecte o Claude em Configurações para analisar.';
  const extra = explore && !settings.useApi ? ', mais o que o Claude consultar no repositório' : '';
  const e = await api.estimate(model, full, onlyNew);
  if (onlyNew) {
    if (!e.tokens) return 'Não é preciso usar o Claude: a atualização não gasta tokens.';
    const all = await api.estimate(model, full, false);
    if (e.fits) return `Cerca de ${nf.format(e.tokens)} tokens de entrada para o que mudou; a PR inteira usaria ${nf.format(all.tokens)}${extra}`;
  }
  const missing = e.missing ? `. ${plural(e.missing, 'arquivo', 'arquivos')} sem código completo disponível` : '';
  if (e.cost === null) return `Cerca de ${nf.format(e.tokens)} tokens de entrada, do limite do seu plano${extra}${missing}`;
  return e.fits ? `${nf.format(e.tokens)} tokens de entrada (${usd(e.cost)}), mais a saída${missing}` : `São ${nf.format(e.tokens)} tokens, e isso não cabe no contexto do modelo.${full ? ' Tente sem o código completo.' : ''}`;
}

function AnalyzeBar() {
  const pr = useApp((s) => s.pr)!, saved = useApp((s) => s.saved), running = useApp((s) => s.running);
  const full = useApp((s) => s.full), explore = useApp((s) => s.explore), chosen = useApp((s) => s.model);
  const settings = useSettings(), domains = useDomains(), lessons = useLessons();
  const model = chosen || settings?.models[0].id || '';
  const onlyNew = !!saved?.stale, off = !!running || !!pr.unavailable;
  const { data, error, isFetching } = useQuery({ queryKey: ['estimate', ...prKey(model, full, onlyNew, explore)], queryFn: () => estimate(settings!, model, full, onlyNew, explore), enabled: !!settings && !pr.unavailable });
  return (
    <section id="analyze-bar" className="card">
      <div className="row">
        <Button id="analyze" variant="primary" title="Analisar (a)" disabled={off} onClick={() => analyze()}><Sparkles className="icon" />{!saved ? 'Analisar com o Claude' : onlyNew ? 'Analisar só o que mudou' : 'Analisar de novo'}</Button>
        {onlyNew && <Button id="analyze-all" disabled={off} onClick={() => analyze(false)}><Sparkles className="icon" />Analisar tudo de novo</Button>}
        <label>Modelo <Select id="model" value={model} onChange={(e) => useApp.setState({ model: e.target.value })}>{settings?.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select></label>
        <label><input id="full" type="checkbox" checked={full} onChange={(e) => useApp.setState({ full: e.target.checked })} /> Código completo dos arquivos</label>
        <label title="O Claude lê e busca numa cópia do repositório para conferir o que aponta. Gasta mais tokens."><input id="explore" type="checkbox" checked={explore} disabled={settings?.useApi} onChange={(e) => setExplore(e.target.checked)} /> Consultar o repositório</label>
      </div>
      <p className="muted" id="estimate">{pr.unavailable ? '' : isFetching ? 'Estimando tokens…' : error ? errorText(error) : data}</p>
      <p className="muted">
        {!pr.unavailable && domains && lessons && <span id="context">{pr.guides.length ? pr.guides.join(' e ') : 'Sem CLAUDE.md ou AGENTS.md'} · mapa com {plural(domains.length, 'domínio', 'domínios')} · {plural(lessons.length, 'aprendizado', 'aprendizados')}</span>}{' '}
        <Button id="edit-domains" variant="link" onClick={() => openDialog({ kind: 'domains' })}><Boxes className="icon" />Editar mapa</Button>{' '}
        <Button id="edit-lessons" variant="link" onClick={() => openDialog({ kind: 'lessons' })}><GraduationCap className="icon" />Editar aprendizados</Button>
      </p>
    </section>
  );
}

// ---------- Novidades ----------
// Há commits depois da análise: quais são e quanto mudou.
function Stale({ saved }: { saved: SavedReview }) {
  const pr = useApp((s) => s.pr)!;
  const { data: c, error } = useQuery({ queryKey: prKey('changes', saved.sha), queryFn: () => api.changes(pr.id, saved.sha) });
  return (
    <div id="stale"><Banner icon={GitCommitHorizontal}>
      <p><strong>{!c ? 'A PR mudou depois desta análise.' : c.commits.length ? `${plural(c.commits.length, 'commit novo', 'commits novos')} depois desta análise, com mudanças em ${plural(c.files.length, 'arquivo', 'arquivos')}` : c.files.length ? `A PR mudou em ${plural(c.files.length, 'arquivo', 'arquivos')} depois desta análise` : 'A branch foi atualizada, mas o conteúdo da PR não mudou'}</strong></p>
      {error && <p>{errorText(error)} Use "Analisar tudo de novo".</p>}
      {c && c.commits.length > 0 && <CommitList commits={c.commits} />}
      {c && c.files.length > 0 && <Button variant="link" onClick={async () => {
        if (await setRange(saved.sha)) showTab('files');
      }}>Ver o que mudou</Button>}
    </Banner></div>
  );
}
function Update({ u, review }: { u: ReviewUpdate; review: Review }) {
  return (
    <section id="update" className="card">
      <h2>O que mudou desde a análise anterior</h2><p><Rich text={u.changes} /></p>
      <p className="muted">{plural(u.commits, 'commit', 'commits')} desde {String(u.since).slice(0, 7)} · {plural(review.findings.filter((f) => f.isNew).length, 'problema novo', 'problemas novos')} · {plural(u.resolved.length, 'resolvido', 'resolvidos')}</p>
      {u.resolved.length > 0 && <ul className="resolved">{u.resolved.map((f) => <li key={f.file + f.title}><CircleCheck className="icon ok" /><span><Rich text={f.title} /><span className="muted"> {f.file}</span></span></li>)}</ul>}
    </section>
  );
}

// ---------- Resultado ----------
const fragileLevel = (percent: number) => (percent >= 15 ? 'high' : percent >= 5 ? 'medium' : 'low');

// Uma PR de um problema só não precisa da seção: o resumo já diz tudo.
function Goals({ goals = [], split }: Review) {
  if (goals.length < 2) return null;
  return (
    <section id="goals-section">
      <h2>Problemas que esta PR resolve ({goals.length})</h2>
      {split?.recommended && <Banner text icon={Split}><strong>Esta PR poderia ser dividida. </strong><Rich text={split.how} /></Banner>}
      <div className="cards">{goals.map((g, i) => {
        const files = new Set(g.parts.map((p) => p.file)).size;
        return (
          <article key={g.id} className="card goal"><Target className="icon" /><div>
            <div className="comment-head"><strong><Rich text={g.title} /></strong><Chip>{LABELS.type[g.type] ?? g.type}</Chip>{g.separable && <Chip title="Não depende dos outros problemas desta PR">Independente</Chip>}</div>
            <p><Rich text={g.problem} /></p>{files > 0 && <Button variant="link" onClick={() => showGoal(i)}>Ver {plural(files, 'arquivo', 'arquivos')} deste problema</Button>}
          </div></article>
        );
      })}</div>
    </section>
  );
}
// Uma atualização pode partir um trecho em vários com o mesmo motivo: na lista, ele aparece uma vez.
function Chores({ chores = [], choreShare: share }: Review) {
  const list = chores.filter((c, i) => chores.findIndex((x) => x.file === c.file && x.why === c.why) === i);
  return (
    <section id="chore-section">
      <h2>Chore</h2>
      <p>Mudou a forma do código, mas não o que ele faz.</p>
      {!!share?.total && <p className="muted">{share.lines} de {plural(share.total, 'linha de código alterada', 'linhas de código alteradas')}, entre adicionadas e removidas. Testes, documentação e arquivos de dados não entram na conta.</p>}
      <ul>{list.map((c) => <li key={`${c.file}:${c.start}:${c.why}`}><FileLink path={c.file} line={c.start} /> <Rich text={c.why} /></li>)}</ul>
    </section>
  );
}
function Suppressed({ list }: { list: NonNullable<Review['suppressed']> }) {
  return <details id="suppressed"><summary><Chevron />{plural(list.length, 'problema omitido', 'problemas omitidos')} por causa do que você ensinou</summary><ul>{list.map((s) => <li key={s.file + s.title}><Rich text={s.title} /> <FileLink path={s.file} /></li>)}</ul></details>;
}

function DomainDetail({ review, selected }: { review: Review; selected?: string }) {
  const d = review.domains.find((x) => x.id === selected);
  if (d) return <><h3>{d.name}</h3><p><Rich text={d.changes} /></p><p><strong>Verificar: </strong><Rich text={d.attention_reason} /></p><div className="file-links">{d.files.map((f) => <FileLink key={f} path={f} />)}</div></>;
  const high = review.domains.filter((x) => x.attention === 'high');
  return <>
    <h3>Onde olhar primeiro</h3>
    {high.length ? high.map((x) => <p key={x.id}><strong>{x.name}: </strong><Rich text={x.attention_reason} /></p>) : <p>Nenhum domínio exige atenção alta.</p>}
    <p className="muted">Selecione um domínio para ver os detalhes e filtrar os problemas.</p>
  </>;
}

const CHANGE: Record<string, string> = { added: 'Adicionado', modified: 'Modificado', removed: 'Removido', unchanged: 'Inalterado' };
// Escolher um passo mostra o código dele e por onde se chega e se sai.
function FlowCard({ f, source, visible }: { f: Flow; source: string; visible: boolean }) {
  const [at, setAt] = useState<number>();
  const s = at === undefined ? undefined : f.steps[at];
  const links = (name: string, side: 'from' | 'to', other: 'from' | 'to') => {
    const found = f.edges.filter((e) => e[side] === s!.id).map((e) => ({ i: f.steps.findIndex((x) => x.id === e[other]), label: e.label })).filter((e) => e.i >= 0);
    return found.length > 0 && <p><span className="muted">{name} </span>{found.map((e, n) => <Fragment key={n}>{n > 0 && ', '}<Button variant="link" onClick={() => setAt(e.i)}>{f.steps[e.i].label}</Button>{e.label && <span className="muted"> ({e.label})</span>}</Fragment>)}</p>;
  };
  return (
    <article className="card"><h3><Rich text={f.name} /></h3><p><Rich text={f.description} /></p>
      <Mermaid label={`Fluxo ${f.name}`} source={source} visible={visible} selected={at} onNode={(i) => setAt(i === at ? undefined : i)}>
        <div className="step" aria-live="polite">
          {!s ? <p className="muted">Escolha um passo para ver o código dele. Arraste para mover e use Ctrl com a roda do mouse para aproximar.</p> : <>
            <div className="comment-head"><strong>{s.label}</strong><Tag className={s.change}>{CHANGE[s.change] ?? s.change}</Tag></div>
            {links('Vem de', 'to', 'from')}{links('Segue para', 'from', 'to')}
            {s.file ? <><FileLink path={s.file} line={s.line} title="Ver no diff" /><Snippet f={{ file: s.file, line: s.line ?? null }} /></> : <p className="muted">{s.file === undefined ? 'Esta análise é anterior à ligação dos passos com o código. Analise de novo para tê-la.' : 'O Claude não ligou este passo a um arquivo.'}</p>}
          </>}
        </div>
      </Mermaid>
    </article>
  );
}

function Result({ saved, visible }: { saved: SavedReview; visible: boolean }) {
  const { review, usage } = saved;
  const unavailable = useApp((s) => s.pr!.unavailable);
  const [selected, setSelected] = useState<string>();
  const select = (id: string) => setSelected((old) => (old === id ? undefined : id));
  const d = review.domains.find((x) => x.id === selected);
  const here = (kind: FindingKind) => ofKind(review, kind).filter((f) => !d || f.domain === d.id);
  const all = here('bug'), findings = all.filter((f) => !isTest(f.file)), inTests = all.length - findings.length, breaches = here('security').length, layout = here('responsive').length + here('fluid').length;
  const fragile = review.fragility;
  const graphs = useMemo(() => ({
    domains: toMermaid(review.domains.map((x) => ({ id: x.id, label: x.name, cls: x.touched ? x.attention : 'untouched' })), review.domain_edges, 'LR'),
    flows: review.flows.map((f) => toMermaid(f.steps.map((s) => ({ ...s, cls: s.change })), f.edges)),
  }), [review]);
  const facts: [string, string, string][] = [['Tipo', LABELS.type[review.type], ''], ['Risco', LABELS.level[review.risk], review.risk], ['Veredito sugerido', LABELS.verdict[review.verdict], '']];
  if (fragile?.percent != null) facts.push(['Código preciosista', `${fragile.percent}%`, fragileLevel(fragile.percent)]);
  if (review.choreShare) facts.push(['Chore', `${review.choreShare.percent}%`, '']);
  const when = new Date(saved.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div id="review">
      {saved.stale && !unavailable && <Stale saved={saved} />}
      {review.update && <Update u={review.update} review={review} />}
      <section>
        <dl id="classification">{facts.map(([k, v, cls]) => <div key={k}><dt>{k}</dt><dd className={cls}>{v}</dd></div>)}</dl>
        <p id="summary"><Rich text={review.summary} /></p>
        <p id="rationale" className="muted"><Rich text={review.rationale} /></p>
      </section>
      <Goals {...review} />
      <section>
        <h2 id="findings-title">{d ? `Problemas em ${d.name}` : 'Problemas'} ({findings.length})</h2>
        <div id="findings" className="cards">{findings.length ? findings.map((f) => <FindingCard key={`${f.file}:${f.line}:${f.title}`} f={f} />) : <Empty icon={CircleCheck} text="Nenhum problema encontrado." />}</div>
        {breaches > 0 && <p id="security-findings"><Button variant="link" onClick={() => showTab('security')}><ShieldAlert className="icon" />{plural(breaches, 'brecha de segurança', 'brechas de segurança')}, na aba Segurança</Button></p>}
        {layout > 0 && <p id="layout-findings"><Button variant="link" onClick={() => showTab('layout')}><TabletSmartphone className="icon" />{plural(layout, 'problema', 'problemas')} de responsividade ou fluidez, na aba Responsividade</Button></p>}
        {inTests > 0 && <p id="test-findings"><Button variant="link" onClick={() => showTab('tests')}><FlaskConical className="icon" />{plural(inTests, 'problema', 'problemas')} no código dos testes, na aba Testes</Button></p>}
        {!!review.suppressed?.length && <Suppressed list={review.suppressed} />}
      </section>
      {fragile && (
        <section id="fragile-section">
          <h2>Código preciosista</h2>
          <div id="fragile" className="cards">
            <p><Rich text={fragile.summary} /></p>
            {!!fragile.total && <p className="muted">{fragile.lines} de {plural(fragile.total, 'linha de código adicionada', 'linhas de código adicionadas')} {fragile.lines === 1 ? 'está' : 'estão'} em trechos mais específicos ou complexos do que o necessário. Testes, documentação e arquivos de dados não entram na conta.</p>}
            {ofKind(review, 'fragile').map((f) => <FindingCard key={`${f.file}:${f.line}:${f.title}`} f={f} code />)}
          </div>
        </section>
      )}
      {!!review.chores?.length && <Chores {...review} />}
      <section>
        <h2>Domínios</h2>
        <p className="legend"><span className="high">Atenção alta</span><span className="medium">Atenção média</span><span className="low">Atenção baixa</span><span className="untouched">Afetado, sem alteração</span></p>
        <Mermaid id="domain-graph" label="Grafo dos domínios" source={graphs.domains} visible={visible} selected={review.domains.findIndex((x) => x.id === selected)} onNode={(i) => select(review.domains[i].id)}>
        <div id="domain-list" className="row" role="group" aria-label="Filtrar por domínio">
          {review.domains.map((x) => <Button key={x.id} aria-pressed={x.id === selected} onClick={() => select(x.id)}><span className={`dot ${x.touched ? x.attention : 'untouched'}`} />{x.name}</Button>)}
        </div>
        <div id="domain-detail" aria-live="polite"><DomainDetail review={review} selected={selected} /></div>
        </Mermaid>
      </section>
      <section>
        <h2>Fluxos alterados</h2>
        <p className="legend"><span className="added">Adicionado</span><span className="modified">Modificado</span><span className="removed">Removido</span><span className="unchanged">Inalterado</span></p>
        <div id="flows" className="cards">
          {review.flows.length ? review.flows.map((f, i) => <FlowCard key={i} f={f} source={graphs.flows[i]} visible={visible} />) : <Empty icon={Workflow} text="Nenhum fluxo de execução mudou." />}
        </div>
      </section>
      <p id="usage" className="muted">{[`Análise de ${when}`, usage.model, tokens(usage), usage.cost != null && `cerca de ${usd(usage.cost)}`,
        usage.plan?.fiveHour != null && `${usage.plan.fiveHour}% do limite de 5 horas do plano já usado${usage.plan.week != null ? `, ${usage.plan.week}% do semanal` : ''}`].filter(Boolean).join(' · ')}</p>
    </div>
  );
}

export function Analysis({ visible }: { visible: boolean }) {
  const saved = useApp((s) => s.saved);
  return <>
    <AnalyzeBar />
    {saved ? <Result key={saved.date} saved={saved} visible={visible} /> : <div id="no-review"><Empty icon={Sparkles} text="Analise para ver o risco, os domínios afetados, os problemas e os fluxos que mudaram. Os problemas também aparecem dentro do diff." /></div>}
  </>;
}
