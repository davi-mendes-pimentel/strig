// Projetos que o Claude pode consultar junto com um repositório. A lista vale para o repositório; as branches, só para a PR aberta.
import { useQuery } from '@tanstack/react-query';
import { FolderGit2, FolderPlus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { Pr } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { qc } from '@/lib/queries';
import { openDialog, updateWork, useApp } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { Input } from './ui/field';
import { tr } from '../../../shared/i18n.ts';

const MAX_REFS = 5; // o mesmo limite do processo principal
const refresh = () => qc.invalidateQueries({ queryKey: ['related'] });
export const useRelated = () => useQuery({ queryKey: ['related'], queryFn: () => api.related(), meta: { toast: true }, staleTime: 0 }).data;

function Branches({ repo, dir, pr }: { repo: string; dir: string; pr: Pr }) {
  const chosen = useApp((s) => s.work.related?.[dir]) ?? [], [text, setText] = useState('');
  const { data: all } = useQuery({ queryKey: ['related', repo, dir], queryFn: () => api.relatedBranches(repo, dir), meta: { toast: true } });
  const save = (list: string[]) => updateWork((w) => ({ ...w, related: { ...w.related, [dir]: list } }), pr);
  const add = () => {
    const ref = text.trim();
    if (!ref) return;
    if (!all?.includes(ref)) return toast(tr('A branch {ref} não existe neste projeto. Se ela é nova, rode git fetch nele.', { ref }), true);
    if (!chosen.includes(ref)) save([...chosen, ref]);
    setText('');
  };
  const id = `branches-${btoa(encodeURIComponent(dir)).replace(/=/g, '')}`;
  return (
    <div className="stack">
      <div className="row related-refs">
        {chosen.length ? chosen.map((ref) => (
          <span key={ref} className={`chip ${all && !all.includes(ref) ? 'gone' : ''}`} title={all && !all.includes(ref) ? tr('Esta branch não existe mais; o Claude não a lê') : undefined}>
            <code>{ref}</code><IconButton label={tr('Tirar {ref}', { ref })} onClick={() => save(chosen.filter((r) => r !== ref))}><X className="icon" /></IconButton>
          </span>
        )) : <span className="muted">{tr('Versão atual da pasta. Escolha branches para o Claude ler outras versões nesta PR.')}</span>}
      </div>
      {chosen.length < MAX_REFS && <div className="row">
        <Input className="flex-1" list={id} placeholder={tr('Branch, local ou remota')} aria-label={tr('Branch de {name} para esta PR', { name: dir.split('/').pop() })} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
        <datalist id={id}>{all?.filter((r) => !chosen.includes(r)).map((r) => <option key={r} value={r} />)}</datalist>
        <Button size="sm" onClick={add}>{tr('Adicionar branch')}</Button>
      </div>}
    </div>
  );
}

// Sem `pr`: só a lista (Configurações). Com `pr`: também as branches de cada projeto nesta PR.
export function RelatedRepo({ repo, dirs, pr }: { repo: string; dirs: string[]; pr?: Pr }) {
  return (
    <div className="stack related-repo">
      {!pr && <strong>{repo}</strong>}
      {dirs.map((dir) => (
        <div key={dir} className="stack related-dir">
          <div className="server-row"><code>{dir}</code><span className="spacer" /><IconButton label={tr('Tirar {dir}', { dir })} onClick={() => api.removeRelated(repo, dir).then(refresh, report)}><Trash2 className="icon" /></IconButton></div>
          {pr && <Branches repo={repo} dir={dir} pr={pr} />}
        </div>
      ))}
      <div className="row"><Button size="sm" run={async () => void ((await api.addRelated(repo)) && refresh())}><FolderPlus className="icon" />{tr('Adicionar projeto')}</Button></div>
    </div>
  );
}

export function RelatedDialog() {
  const pr = useApp((s) => s.pr)!, list = useRelated(), mine = list?.find((r) => r.repo === pr.repo.toLowerCase());
  return (
    <Dialog id="related-dialog" className="w-[min(720px,94vw)]" title={<><FolderGit2 className="icon" /> {tr('Projetos relacionados')}</>} onClose={() => openDialog(null)}>
      <p className="muted">{tr('Com "Consultar o repositório" ligado, o Claude também lê estes projetos. A lista vale para todo o repositório; as branches valem só para esta PR e ficam salvas com ela.')}</p>
      {!list ? null : mine ? <RelatedRepo repo={mine.repo} dirs={mine.dirs} pr={pr} /> : <p className="muted">{tr('Informe a pasta do clone deste repositório para relacionar projetos a ele.')}</p>}
      <div className="row end"><Button variant="primary" onClick={() => openDialog(null)}>{tr('Fechar')}</Button></div>
    </Dialog>
  );
}
