import { CircleCheck, Download, FolderPlus, Pencil, Sparkles, TextSearch, Trash2, Upload } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { SecretName, ServerInfo, Settings as Values, Sources, Theme } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, plural } from '@/lib/format';
import { qc, refreshLists, usePrefs, useSettings } from '@/lib/queries';
import { openDialog, reloadPrData } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { Banner } from './text';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { Input, Select, Textarea } from './ui/field';
import { type Lang, lang, tr } from '../../../shared/i18n.ts';

export const setTheme = (theme: Theme) => api.setPrefs({ theme }).then((p) => void qc.setQueryData(['prefs'], p), report);
export const toggleTheme = () => setTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark');

const SECRETS: Partial<Record<SecretName, string>> = { github: tr('token do GitHub'), bitbucket: tr('conta do Bitbucket'), anthropic: tr('chave da Anthropic') };
async function saveSettings(values: Parameters<typeof api.setSettings>[0]) {
  qc.setQueryData(['settings'], await api.setSettings(values));
  if (values.github != null || values.bitbucket != null || values.bitbucketUser != null) await refreshLists();
  reloadPrData();
}
function claudeStatus({ useApi, claude: cc }: Values) {
  if (useApi) return tr('As análises usam a chave da API.');
  if (cc?.loggedIn) return tr('As análises usam o Claude Code desta máquina{v0}.', { v0: cc.plan ? tr(', com seu plano {v0}{v1}', { v0: cc.plan[0].toUpperCase(), v1: cc.plan.slice(1) }) : '' });
  return cc ? tr('O Claude Code está instalado, mas sem login. Rode no terminal: {bin} auth login', { bin: cc.bin }) : tr('Claude Code não encontrado. Instale-o para usar sua assinatura do Claude, ou informe uma chave da API.');
}

const exportAs = (markdown: boolean) => async () => {
  const r = await api.exportKnowledge(markdown);
  if (!r) return toast(tr('Nada foi exportado. Na janela de salvar, confirme clicando no botão, não com Enter.'));
  toast(tr('Exportado em {path}: {plural} e {plural2}.', { path: r.path, plural: plural(r.repos, tr('mapa de domínios'), tr('mapas de domínios')), plural2: plural(r.reviews, tr('análise'), tr('análises')) }));
};
async function importFile() {
  const r = await api.importKnowledge();
  if (!r) return toast(tr('Nada foi importado. Na janela de seleção, confirme clicando no botão de abrir, não com Enter.'));
  toast(tr('Importado: {plural} e {plural2}.', { plural: plural(r.repos, tr('mapa de domínios'), tr('mapas de domínios')), plural2: plural(r.reviews, tr('análise nova'), tr('análises novas')) }));
  for (const key of ['saved', 'domains', 'lessons']) qc.invalidateQueries({ queryKey: [key] });
}

export function Settings() {
  const s = useSettings(), prefs = usePrefs();
  return s && <SettingsForm s={s} theme={prefs?.theme ?? 'system'} />;
}
function SettingsForm({ s, theme }: { s: Values; theme: Theme }) {
  const close = () => openDialog(null);
  const secret = (name: 'github' | 'bitbucket' | 'anthropic') => <Input className="my-1 block w-full" name={name} type="password" autoComplete="off" placeholder={s[name] ? tr('Configurado. Deixe em branco para manter.') : ''} />;
  return (
    <Dialog id="settings" title={tr('Configurações')} onClose={close}>
      <form id="settings-form" onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const text = (name: string) => String(form.get(name) ?? '').trim();
        const values: Parameters<typeof api.setSettings>[0] = { plain: form.has('plain') };
        if (text('bitbucketUser') !== s.bitbucketUser) values.bitbucketUser = text('bitbucketUser');
        for (const name of ['github', 'bitbucket', 'anthropic'] as const) if (text(name)) values[name] = text(name);
        close();
        try {
          await saveSettings(values);
          toast(tr('Configurações salvas.'));
        } catch (err) {
          report(err);
        }
      }}>
        <label className="inline-label">{tr('Tema')}{' '}<Select id="theme" value={theme} onChange={(e) => setTheme(e.target.value as Theme) /* vale na hora, sem esperar o Salvar */}><option value="system">{tr('Igual ao do sistema')}</option><option value="light">{tr('Claro')}</option><option value="dark">{tr('Escuro')}</option></Select></label>
        <label className="inline-label">{tr('Idioma')}{' '}<Select id="lang" value={lang()} onChange={(e) => confirm(tr('O Strig vai reiniciar para trocar o idioma. Continuar?')) && api.setPrefs({ lang: e.target.value as Lang }).catch(report)}><option value="pt">Português</option><option value="en">English</option></Select>
          <small>{tr('Vale para a interface e para o que o Claude escreve daqui em diante. Análises já salvas continuam no idioma em que foram feitas.')}</small></label>
        <label>{tr('Token do GitHub')}{secret('github')}
          <small>{tr('Um token clássico com escopo "repo" alcança todos os seus repositórios. Um token fine-grained alcança só o dono escolhido e precisa de "Pull requests" (leitura e escrita) e "Contents" (leitura; escrita para mesclar). Para ler logs dos checks, "Actions" (leitura).')}</small>
        </label>
        <fieldset className="stack">
          <legend>{tr('Bitbucket Cloud')}</legend>
          <label>{tr('E-mail da conta Atlassian')}{' '}<Input className="my-1 block w-full" name="bitbucketUser" type="email" autoComplete="off" defaultValue={s.bitbucketUser} /></label>
          <label>{tr('Token de API')}{secret('bitbucket')}
            <small>{tr('Crie um "API token with scopes" para o Bitbucket em')}{' '}<a href="https://id.atlassian.com/manage-profile/security/api-tokens">{tr('id.atlassian.com')}</a>{tr(', com as permissões')}{' '}<code>{tr('read:user')}</code>, <code>{tr('read:workspace')}</code>, <code>{tr('read:repository')}</code>, <code>{tr('read:pullrequest')}</code>, <code>{tr('write:pullrequest')}</code>{' '}{tr('e, para os logs,')}{' '}<code>{tr('read:pipeline')}</code>{' '}{tr('(todas terminam em')}{' '}<code>{tr(':bitbucket')}</code>{tr('). O token vence em até um ano.')}</small>
          </label>
        </fieldset>
        <Banner text icon={Sparkles} info><span id="claude-status">{claudeStatus(s)}</span></Banner>
        <label>{tr('Chave da API da Anthropic (opcional)')}{secret('anthropic')}
          <small>{tr('Só é usada se não houver um Claude Code conectado. O consumo é cobrado por créditos.')}</small>
        </label>
        <div id="remove" className="row">
          {s.saved.filter((name) => SECRETS[name]).map((name) => <Button key={name} run={() => saveSettings({ [name]: '', ...(name === 'bitbucket' && { bitbucketUser: '' }), plain: s.plain })}><Trash2 className="icon" />{tr('Remover')}{' '}{SECRETS[name]}</Button>)}
        </div>
        <p id="storage" className="muted">{s.persistent ? tr('As credenciais ficam criptografadas pelo chaveiro do sistema.') : tr('Nenhum chaveiro do sistema foi encontrado. Sem a opção abaixo, as credenciais valem só até fechar o app.')}</p>
        {!s.persistent && <label id="plain-row"><input name="plain" type="checkbox" defaultChecked={s.plain} />{' '}{tr('Lembrar neste computador, sem criptografia')}</label>}
        <h3>{tr('Inspeção de código')}</h3>
        <Servers />
        <h3>{tr('Projetos relacionados')}</h3>
        <Related />
        <h3>{tr('Conhecimento salvo')}</h3>
        <p className="muted">{tr('Mapas de domínios, aprendizados e análises. Credenciais e rascunhos não são exportados.')}</p>
        <div className="row">
          <Button id="export" title={tr('Arquivo JSON que pode ser importado em outra máquina')} run={exportAs(false)}><Download className="icon" />{tr('Exportar backup')}</Button>
          <Button id="export-md" title={tr('Arquivo de texto para ler ou compartilhar')} run={exportAs(true)}><Download className="icon" />{tr('Exportar em Markdown')}</Button>
          <Button id="import" run={importFile}><Upload className="icon" />{tr('Importar')}</Button>
        </div>
        <div className="row end">
          <Button onClick={close}>{tr('Cancelar')}</Button>
          <Button variant="primary" type="submit" onClick={(e) => {
            // o Bitbucket precisa dos dois: o aviso sai no próprio campo, sem fechar a janela
            const f = e.currentTarget.form!.elements as unknown as Record<'bitbucketUser' | 'bitbucket', HTMLInputElement>;
            const email = f.bitbucketUser.value.trim(), token = f.bitbucket.value.trim() || s.bitbucket;
            f.bitbucketUser.setCustomValidity(token && !email ? tr('Informe o e-mail da conta Atlassian.') : '');
            f.bitbucket.setCustomValidity(email && !token ? tr('Informe o token de API.') : '');
          }}>{tr('Salvar')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- Projetos relacionados ----------
function Related() {
  const { data } = useQuery({ queryKey: ['related'], queryFn: () => api.related(), meta: { toast: true }, staleTime: 0 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['related'] });
  return <>
    <p className="muted">{tr('Com "Consultar o repositório" ligado, o Claude também lê estes projetos ao analisar, conversar, corrigir, resolver conflitos e montar cenários; por exemplo, o frontend que consome uma API. Vai uma cópia do último commit de cada um: alterações não commitadas, arquivos fora do git e arquivos de segredo (.env, chaves) não vão.')}</p>
    {data && !data.length && <p className="muted">{tr('Nenhum repositório desta máquina ainda. Abra um com a pasta do clone para relacionar projetos a ele.')}</p>}
    <div id="related">{data?.map(({ repo, dirs }) => (
      <div key={repo} className="stack related-repo">
        <strong>{repo}</strong>
        {dirs.map((dir) => <div key={dir} className="server-row"><code>{dir}</code><span className="spacer" /><IconButton label={tr('Tirar {dir}', { dir })} onClick={() => api.removeRelated(repo, dir).then(refresh, report)}><Trash2 className="icon" /></IconButton></div>)}
        <div className="row"><Button size="sm" run={async () => void ((await api.addRelated(repo)) && refresh())}><FolderPlus className="icon" />{tr('Adicionar projeto')}</Button></div>
      </div>
    ))}</div>
  </>;
}

// ---------- Servidores de linguagem ----------
const FROM = { local: tr('Encontrado na máquina'), builtin: tr('Pronto para usar'), installed: tr('Instalado pelo Strig') };
const saveInfo = (info: Sources) => void qc.setQueryData(['sources'], info);
function ServerButton({ run, title, icon, label }: { run: () => Promise<Sources>; title: string; icon: ReactNode; label: string }) {
  const [busy, setBusy] = useState(false);
  return <Button title={title} run={async () => {
    setBusy(true);
    try {
      saveInfo(await run());
    } finally {
      setBusy(false);
    }
  }}>{icon}{busy ? 'Aguarde…' : label}</Button>;
}
function ServerRow(s: ServerInfo) {
  const ready = s.from && !s.blocked;
  return (
    <div className="server-row">
      {ready ? <CircleCheck className="icon ok" /> : <TextSearch className="icon muted" />}<strong>{s.name}</strong>
      <span className="muted">{s.blocked ? tr('Precisa do bubblewrap') : s.from ? FROM[s.from] : s.installable ? tr('Não instalado') : tr('Não encontrado na máquina')}</span><span className="spacer" />
      {!s.from && s.installable && <ServerButton label={tr('Instalar')} title={tr('Baixar de {origin}', { origin: s.origin })} icon={<Download className="icon" />} run={() => api.installServer(s.name)} />}
      {s.from === 'installed' && <ServerButton label={tr('Remover')} title={tr('Apagar a instalação feita pelo Strig')} icon={<Trash2 className="icon" />} run={() => api.uninstallServer(s.name)} />}
    </div>
  );
}
function Servers() {
  const { data: info } = useQuery({ queryKey: ['sources'], queryFn: () => api.getSources(), meta: { toast: true }, staleTime: 0 });
  const [editing, setEditing] = useState(false);
  return <>
    {info && <p id="servers-note" className="muted">{tr('Sem servidor, a linguagem usa busca por texto no git.')}{info.sandbox ? tr(' Os servidores rodam sem rede e sem escrever nos seus arquivos.') : tr(' Instale o bubblewrap (bwrap) para isolar os servidores; sem ele, alguns ficam desativados.')}</p>}
    <div id="servers">{info?.servers.map((s) => <ServerRow key={s.name} {...s} />)}</div>
    <div className="row"><Button id="edit-sources" disabled={!info} onClick={() => setEditing(true)}><Pencil className="icon" />{tr('Editar ou importar fontes')}</Button></div>
    {editing && info && <EditSources info={info} onClose={() => setEditing(false)} />}
  </>;
}
function EditSources({ info, onClose }: { info: Sources; onClose: () => void }) {
  const [text, setText] = useState(info.text), [note, setNote] = useState(''), [error, setError] = useState('');
  return (
    <Dialog id="sources-dialog" className="w-[min(820px,94vw)]" title={tr('Fontes de servidores de linguagem')} onClose={onClose}>
      <p className="muted">{tr('Cada fonte diz para quais extensões vale (')}<code>{tr('ext')}</code>{tr('), que programas procurar na máquina (')}<code>{tr('local')}</code>{tr(') e, se puder ser instalada, de onde baixar:')}{' '}<code>{tr('url')}</code>{' '}{tr('com')}{' '}<code>{tr('integrity')}</code>{tr(', ou um módulo')}{' '}<code>{tr('go')}</code>{' '}{tr('com versão fixa. Em')}{' '}<code>{tr('command')}</code>, <code>{'{dir}'}</code>{' '}{tr('é a pasta instalada e')}{' '}<code>{'{node}'}</code>{tr(', o Node do app.')}</p>
      <Textarea id="sources-text" className="font-mono text-[12.5px]/normal" rows={20} spellCheck={false} aria-label={tr('Fontes em JSON')} value={text} onChange={(e) => setText(e.target.value)} />
      {note && <Banner text icon={Download} info><span id="sources-info">{note}</span></Banner>}
      {error && <p id="sources-error" className="error" role="alert">{error}</p>}
      <div className="row end">
        <Button id="sources-import" run={async () => {
          const r = await api.importSources();
          if (!r) return;
          setText(r.text);
          document.getElementById('sources-text')!.scrollTop = 0;
          setNote(tr('{plural}, no começo da lista: {v1}. Confira os endereços e comandos: eles vão baixar e executar programas na sua máquina. Nada vale antes de Salvar.', { plural: plural(r.names.length, tr('fonte importada'), tr('fontes importadas')), v1: r.names.join(', ') }));
        }}><Upload className="icon" />{tr('Importar arquivo')}</Button>
        <Button id="sources-reset" onClick={() => {
          setText(info.defaults);
          setNote(tr('Lista padrão carregada. Ela só vale depois de Salvar.'));
        }}>{tr('Restaurar padrão')}</Button>
        <span className="spacer" />
        <Button onClick={onClose}>{tr('Cancelar')}</Button>
        <Button variant="primary" run={async () => {
          try {
            saveInfo(await api.saveSources(text));
            onClose();
            toast(tr('Fontes salvas.'));
          } catch (e) {
            setError(errorText(e));
          }
        }}>{tr('Salvar')}</Button>
      </div>
    </Dialog>
  );
}
