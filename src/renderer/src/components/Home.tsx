import { CircleAlert, Folder, GitCommitHorizontal, Inbox, Sparkles } from 'lucide-react';
import { place } from '../../../shared/repo.ts';
import type { PrGroup, PrItem } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { ago, plural, progressOf, STATUS, target } from '@/lib/format';
import { repoName, useHome, useSettings } from '@/lib/queries';
import { openDialog, openItem, useApp } from '@/lib/store';
import { toast } from '@/lib/toast';
import { Banner, Empty } from './text';
import { Chip } from './ui/badge';
import { Button } from './ui/button';
import { PickBar, PickBox } from './Group';
import { tr } from '../../../shared/i18n.ts';

function PrCard({ own, ...p }: PrItem & { own?: boolean }) {
  const Icon = STATUS[p.draft ? 'draft' : 'open'][0], { icon: Step, label, cls } = progressOf(p);
  return (
    <div className="pr-pick"><PickBox item={{ repo: p.repo, number: p.number }} title={`${repoName(p.repo)} #${p.number}`} />
    <button className="card pr-card" onClick={() => openItem(target(p))}>
      <Icon className={`icon ${p.draft ? 'muted' : 'ok'}`} />
      <span><strong>{p.title}</strong><span className="muted">{repoName(p.repo)} #{p.number} · {p.author}{' '}{tr('· atualizada')}{' '}{ago(p.updated)}</span></span>
      {!own && <Chip className={cls === 'muted' ? '' : cls}><Step className="icon" />{label}</Chip>}
      {p.reviewed && (p.outdated ? <Chip className="medium"><GitCommitHorizontal className="icon" />{tr('Commits novos')}</Chip> : <Chip><Sparkles className="icon" />{tr('Analisada')}</Chip>)}
    </button></div>
  );
}
const List = ({ title, group, none, own }: { title: string; group: PrGroup; none: string; own?: boolean }) => (
  <section><h2>{title} ({group.total})</h2>{group.items.length ? <div className="cards">{group.items.map((p) => <PrCard key={`${p.repo}${p.number}`} {...p} own={own || p.own} />)}</div> : <Empty icon={Inbox} text={none} />}</section>
);

export function Home() {
  const settings = useSettings(), { data } = useHome();
  const home = settings?.connected.length ? data : undefined;
  return (
    <div id="home" className="page">
      <h1 id="home-title">{home?.toReview.total ? tr('{plural} sua revisão', { plural: plural(home.toReview.total, tr('PR aguarda'), tr('PRs aguardam')) }) : tr('Início')}</h1>
      {settings?.connected.length === 0 && (
        <section id="no-token" className="card">
          <h2>{tr('Conecte seu GitHub ou Bitbucket')}</h2>
          <p>{tr('Com um token de acesso, o Strig lista suas pull requests e seus repositórios, e envia suas revisões.')}</p>
          <Button id="connect" variant="primary" onClick={() => openDialog({ kind: 'settings' })}>{tr('Informar token')}</Button>
        </section>
      )}
      <div id="home-lists">
        {home && <>
          <PickBar />
          {home.notes.map((n) => <Banner text key={n} icon={CircleAlert} info>{n}</Banner>)}
          <List title={tr('Aguardando sua revisão')} group={home.toReview} none={tr('Tudo em dia: nenhuma PR aguarda sua revisão.')} />
          {home.done.total > 0 && <List title={tr('Revisadas por você')} group={home.done} none="" />}
          <List title={tr('Abertas por você')} group={home.mine} none={tr('Você não tem PRs abertas.')} own />
        </>}
      </div>
    </div>
  );
}

export function AskClone() {
  const { repo, item } = useApp((s) => s.clone)!;
  return (
    <div id="clone" className="page">
      <h1 id="clone-title">{tr('Onde está o clone de')}{' '}{repoName(repo)}?</h1>
      <p>{tr('O Strig lê o código do seu clone local. Se ainda não tiver um, clone o repositório e depois escolha a pasta:')}</p>
      <pre id="clone-command">{`git clone ${place(repo).url}.git`}</pre>
      <p className="muted">{tr('O app só baixa para o clone os commits que faltarem. Suas branches e seus arquivos não mudam.')}</p>
      <Button id="pick-clone" variant="primary" run={async () => {
        if (await api.pickClone(repo)) return openItem(item);
        // o Electron informa cancelamento também quando se confirma com Enter um caminho digitado
        toast(tr('Nenhuma pasta escolhida. Na janela de seleção, confirme clicando no botão de abrir, não com Enter.'), true);
      }}><Folder className="icon" />{tr('Escolher pasta do clone')}</Button>
    </div>
  );
}
