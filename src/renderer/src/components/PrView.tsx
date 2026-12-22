// A PR aberta: cabeçalho, avisos e abas.
import { CircleAlert, ClipboardList, FolderGit2, Copy, ExternalLink, Files as FilesIcon, FlaskConical, GitCommitHorizontal, GitCompareArrows, GitMerge, type LucideIcon, MessageCircleQuestionMark, MessageSquare, Monitor, RefreshCw, Send, Server, ShieldAlert, Sparkles, TabletSmartphone, TriangleAlert, Waypoints } from 'lucide-react';
import type { ReactNode } from 'react';
import { isTest } from '../../../shared/patch.ts';
import { api } from '@/lib/api';
import { errorText, nf, plural, STATUS } from '@/lib/format';
import { connectedTo, hostName, qc, repoName, useConflicts, useDiscussion, useSettings } from '@/lib/queries';
import { hasScreens, openChat, openDialog, openReview, reload, reviewHidden, showTab, type Tab, TABS, useApp, useReview } from '@/lib/store';
import { Analysis } from './Analysis';
import { Conflicts } from './Conflicts';
import { MERGE_INFO } from './Dialogs';
import { Files } from './diff/Files';
import { ofKind } from './Evidence';
import { Impact } from './Impact';
import { Infra } from './Infra';
import { Layout } from './Layout';
import { Scenarios, useScenarios } from './Scenarios';
import { Screens } from './Screens';
import { Security } from './Security';
import { Chips, Talk } from './Talk';
import { Chip, Count } from './ui/badge';
import { Button, IconButton } from './ui/button';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { useRelated } from './Related';
import { tr } from '../../../shared/i18n.ts';

const NAMES: Record<Tab, [LucideIcon, string]> = { analysis: [Sparkles, tr('Análise')], files: [FilesIcon, tr('Código')], tests: [FlaskConical, tr('Testes')], impact: [Waypoints, tr('Impacto')], security: [ShieldAlert, tr('Segurança')], infra: [Server, tr('Infra')], layout: [TabletSmartphone, tr('Responsividade')], screens: [Monitor, tr('Telas')], scenarios: [ClipboardList, tr('Cenários')], talk: [MessageSquare, tr('Conversa')], conflicts: [GitCompareArrows, tr('Conflitos')] };

function Header() {
  const pr = useApp((s) => s.pr)!, work = useApp((s) => s.work), settings = useSettings(), { plan, error } = useConflicts();
  const [Icon, label] = STATUS[pr.status ?? (pr.number ? 'open' : 'branch')];
  const n = work.drafts.length, host = hostName(pr.repo);
  return (
    <header id="pr-head">
      <div className="pr-top">
        {!pr.unavailable && <span id="pr-state" className={`state ${pr.status ?? ''}`}><Icon className="icon" />{label}</span>}
        <h1 id="pr-title">{pr.title}{pr.number && <span className="muted"> #{pr.number}</span>}</h1>
        <IconButton id="reload" label={tr('Recarregar')} onClick={reload}><RefreshCw className="icon" /></IconButton>
        {pr.url && <Button asChild variant="icon"><a id="pr-link" href={pr.url} target="_blank" title={tr('Abrir no {host}', { host })} aria-label={tr('Abrir no {host}', { host })}><ExternalLink className="icon" /></a></Button>}
        {!pr.unavailable && <RelatedButton />}
        {!pr.unavailable && <Button id="open-chat" title={tr('Conversar com o Claude sobre a PR (c)')} onClick={() => openChat()}><MessageCircleQuestionMark className="icon" />{tr('Perguntar')}</Button>}
        {pr.number && pr.status === 'open' && !pr.unavailable && connectedTo(settings, pr.repo) && <Button id="open-merge" run={async () => {
          const info = await api.mergeInfo(pr.id);
          if (pr !== useApp.getState().pr) return;
          qc.setQueryData(MERGE_INFO, info);
          openDialog({ kind: 'merge' });
        }}><GitMerge className="icon" />{tr('Mesclar')}</Button>}
        {!reviewHidden(pr, work) && (pr.local
          ? <Button id="open-review" variant="primary" title={tr('Copiar as anotações (r)')} onClick={openReview}><Copy className="icon" />{tr('Copiar anotações')}{n ? ` (${n})` : ''}</Button>
          : <Button id="open-review" variant="primary" title={tr('Enviar revisão (r)')} onClick={openReview}><Send className="icon" />{tr('Enviar revisão')}{n ? ` (${n})` : ''}</Button>)}
      </div>
      <div className="pr-sub">
        <span id="pr-meta" className="muted" title={pr.dir ? tr('Código em {dir}', { dir: pr.dir }) : ''}>{repoName(pr.repo, settings)}{!pr.unavailable && <> · {pr.author} · <code>{pr.head}</code> → <code>{pr.base}</code> · <span className="plus">+{nf.format(pr.additions)}</span> <span className="minus">−{nf.format(pr.deletions)}</span></>}</span>
        {plan ? <button id="conflict-chip" className="chip bad" title={tr('Ver e resolver os conflitos')} onClick={() => showTab('conflicts')}><TriangleAlert className="icon" />{plural(plan.files.length, 'arquivo', 'arquivos')}{' '}{tr('em conflito')}</button>
          : error && <Chip id="conflict-chip" title={errorText(error)}><CircleAlert className="icon" />{tr('Conflitos não verificados')}</Chip>}
        <Chips />
      </div>
    </header>
  );
}

function TabBar() {
  const pr = useApp((s) => s.pr)!, tab = useApp((s) => s.tab), review = useReview(), { plan } = useConflicts(), { data: d } = useDiscussion(), { data: found } = useScenarios();
  const tests = pr.files.filter((f) => f.test).length;
  const counts: Partial<Record<Tab, number>> = {
    analysis: ofKind(review, 'bug').filter((f) => !isTest(f.file)).length, files: pr.files.length - tests, tests, security: ofKind(review, 'security').length, infra: review?.infra?.items.length, layout: ofKind(review, 'responsive').length + ofKind(review, 'fluid').length,
    screens: review?.screens?.length, scenarios: found?.scenarios.length, conflicts: plan ? plan.total || plan.files.length : 0,
  };
  const hidden: Partial<Record<Tab, boolean>> = { layout: !hasScreens(pr, review), screens: !hasScreens(pr, review), conflicts: !plan };
  return (
    <Tabs className="contents" value={tab} onValueChange={(t) => showTab(t as Tab)}>
      <TabsList aria-label={tr('Partes da PR')}>
        {TABS.filter((t) => !hidden[t]).map((t) => {
          const [Icon, name] = NAMES[t];
          // Código e Testes dividem o mesmo painel
          return <TabsTrigger key={t} value={t} id={`open-${t}`} aria-controls={`tab-${t === 'tests' ? 'files' : t}`}><Icon className="icon" />{name} <Count>{t === 'talk' ? d && d.timeline.length + d.threads.length : counts[t] || ''}</Count></TabsTrigger>;
        })}
      </TabsList>
    </Tabs>
  );
}

// Uma aba visitada continua montada, para não perder rolagem, seleção nem o que foi digitado.
function TabPanel({ id, page = true, children }: { id: Tab; page?: boolean; children: (visible: boolean) => ReactNode }) {
  const tab = useApp((s) => s.tab), shown = tab === id || (id === 'files' && tab === 'tests');
  const visited = useApp((s) => s.visited.includes(id) || (id === 'files' && s.visited.includes('tests')));
  return <div role="tabpanel" id={`tab-${id}`} className={page ? 'page' : ''} aria-labelledby={`open-${shown ? tab : id}`} hidden={!shown}>{visited && children(shown)}</div>;
}

// Qual das duas a tela dos arquivos mostra; quando outra aba está aberta, fica a última.
let section: 'code' | 'tests' = 'code';
function Banners() {
  const pr = useApp((s) => s.pr)!, fresh = useApp((s) => s.newCommits);
  return <>
    {fresh && <p id="new-commits" className="banner info"><GitCommitHorizontal className="icon" /><span>{pr.local ? tr('O código mudou desde que você abriu.') : tr('Esta PR recebeu commits novos.')}</span> <Button id="load-new" variant="link" onClick={reload}>{tr('Recarregar')}</Button></p>}
    {!!pr.skipped?.length && <p id="skipped" className="banner"><CircleAlert className="icon" /><span>{tr('Arquivos novos que ficaram de fora:')}{' '}{pr.skipped.map((s) => `${s.path} (${s.why})`).join(', ')}.</span></p>}
    {pr.unavailable && <p id="unavailable" className="banner"><TriangleAlert className="icon" /><span>{tr('Mostrando só a análise salva.')}{' '}{pr.unavailable}</span></p>}
  </>;
}

export function PrView() {
  const tab = useApp((s) => s.tab);
  if (tab === 'files' || tab === 'tests') section = tab === 'tests' ? 'tests' : 'code';
  return (
    <div id="pr">
      <Header />
      <TabBar />
      <Banners />
      <TabPanel id="analysis">{(visible) => <Analysis visible={visible} />}</TabPanel>
      <TabPanel id="files" page={false}>{(visible) => <Files visible={visible} section={section} />}</TabPanel>
      <TabPanel id="impact">{(visible) => <Impact visible={visible} />}</TabPanel>
      <TabPanel id="security">{() => <Security />}</TabPanel>
      <TabPanel id="infra">{() => <Infra />}</TabPanel>
      <TabPanel id="layout">{() => <Layout />}</TabPanel>
      <TabPanel id="screens">{() => <Screens />}</TabPanel>
      <TabPanel id="scenarios">{() => <Scenarios />}</TabPanel>
      <TabPanel id="talk">{() => <Talk />}</TabPanel>
      <TabPanel id="conflicts">{() => <Conflicts />}</TabPanel>
    </div>
  );
}

// Quantos projetos o Claude pode ler com esta PR, e quantas branches foram escolhidas nela.
function RelatedButton() {
  const pr = useApp((s) => s.pr)!, chosen = useApp((s) => s.work.related), dirs = useRelated()?.find((r) => r.repo === pr.repo.toLowerCase())?.dirs ?? [];
  const refs = dirs.reduce((n, d) => n + (chosen?.[d]?.length ?? 0), 0);
  const label = !dirs.length ? tr('Projetos relacionados: nenhum') : tr('Projetos relacionados: {n}, com {refs} branches escolhidas nesta PR', { n: dirs.length, refs });
  return <Button id="open-related" title={label} aria-label={label} onClick={() => openDialog({ kind: 'related' })}><FolderGit2 className="icon" />{dirs.length > 0 && <span>{dirs.length}</span>}</Button>;
}
