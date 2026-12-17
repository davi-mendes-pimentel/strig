import { CircleCheck, Download, Pencil, Sparkles, TextSearch, Trash2, Upload } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { SecretName, ServerInfo, Settings as Values, Sources, Theme } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { errorText, plural } from '@/lib/format';
import { qc, refreshLists, usePrefs, useSettings } from '@/lib/queries';
import { openDialog, reloadPrData } from '@/lib/store';
import { report, toast } from '@/lib/toast';
import { Banner } from './text';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { Input, Select, Textarea } from './ui/field';

export const setTheme = (theme: Theme) => api.setPrefs({ theme }).then((p) => void qc.setQueryData(['prefs'], p), report);
export const toggleTheme = () => setTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark');

const SECRETS: Partial<Record<SecretName, string>> = { github: 'token do GitHub', bitbucket: 'conta do Bitbucket', anthropic: 'chave da Anthropic' };
async function saveSettings(values: Parameters<typeof api.setSettings>[0]) {
  qc.setQueryData(['settings'], await api.setSettings(values));
  if (values.github != null || values.bitbucket != null || values.bitbucketUser != null) await refreshLists();
  reloadPrData();
}
function claudeStatus({ useApi, claude: cc }: Values) {
  if (useApi) return 'As análises usam a chave da API.';
  if (cc?.loggedIn) return `As análises usam o Claude Code desta máquina${cc.plan ? `, com seu plano ${cc.plan[0].toUpperCase()}${cc.plan.slice(1)}` : ''}.`;
  return cc ? `O Claude Code está instalado, mas sem login. Rode no terminal: ${cc.bin} auth login` : 'Claude Code não encontrado. Instale-o para usar sua assinatura do Claude, ou informe uma chave da API.';
}

const exportAs = (markdown: boolean) => async () => {
  const r = await api.exportKnowledge(markdown);
  if (!r) return toast('Nada foi exportado. Na janela de salvar, confirme clicando no botão, não com Enter.');
  toast(`Exportado em ${r.path}: ${plural(r.repos, 'mapa de domínios', 'mapas de domínios')} e ${plural(r.reviews, 'análise', 'análises')}.`);
};
async function importFile() {
  const r = await api.importKnowledge();
  if (!r) return toast('Nada foi importado. Na janela de seleção, confirme clicando no botão de abrir, não com Enter.');
  toast(`Importado: ${plural(r.repos, 'mapa de domínios', 'mapas de domínios')} e ${plural(r.reviews, 'análise nova', 'análises novas')}.`);
  for (const key of ['saved', 'domains', 'lessons']) qc.invalidateQueries({ queryKey: [key] });
}

export function Settings() {
  const s = useSettings(), prefs = usePrefs();
  return s && <SettingsForm s={s} theme={prefs?.theme ?? 'system'} />;
}
function SettingsForm({ s, theme }: { s: Values; theme: Theme }) {
  const close = () => openDialog(null);
  const secret = (name: 'github' | 'bitbucket' | 'anthropic') => <Input className="my-1 block w-full" name={name} type="password" autoComplete="off" placeholder={s[name] ? 'Configurado. Deixe em branco para manter.' : ''} />;
  return (
    <Dialog id="settings" title="Configurações" onClose={close}>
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
          toast('Configurações salvas.');
        } catch (err) {
          report(err);
        }
      }}>
        <label className="inline-label">Tema <Select id="theme" value={theme} onChange={(e) => setTheme(e.target.value as Theme) /* vale na hora, sem esperar o Salvar */}><option value="system">Igual ao do sistema</option><option value="light">Claro</option><option value="dark">Escuro</option></Select></label>
        <label>Token do GitHub{secret('github')}
          <small>Um token clássico com escopo "repo" alcança todos os seus repositórios. Um token fine-grained alcança só o dono escolhido e precisa de "Pull requests" (leitura e escrita) e "Contents" (leitura; escrita para mesclar). Para ler logs dos checks, "Actions" (leitura).</small>
        </label>
        <fieldset className="stack">
          <legend>Bitbucket Cloud</legend>
          <label>E-mail da conta Atlassian <Input className="my-1 block w-full" name="bitbucketUser" type="email" autoComplete="off" defaultValue={s.bitbucketUser} /></label>
          <label>Token de API{secret('bitbucket')}
            <small>Crie um "API token with scopes" para o Bitbucket em <a href="https://id.atlassian.com/manage-profile/security/api-tokens">id.atlassian.com</a>, com as permissões <code>read:user</code>, <code>read:workspace</code>, <code>read:repository</code>, <code>read:pullrequest</code>, <code>write:pullrequest</code> e, para os logs, <code>read:pipeline</code> (todas terminam em <code>:bitbucket</code>). O token vence em até um ano.</small>
          </label>
        </fieldset>
        <Banner text icon={Sparkles} info><span id="claude-status">{claudeStatus(s)}</span></Banner>
        <label>Chave da API da Anthropic (opcional){secret('anthropic')}
          <small>Só é usada se não houver um Claude Code conectado. O consumo é cobrado por créditos.</small>
        </label>
        <div id="remove" className="row">
          {s.saved.filter((name) => SECRETS[name]).map((name) => <Button key={name} run={() => saveSettings({ [name]: '', ...(name === 'bitbucket' && { bitbucketUser: '' }), plain: s.plain })}><Trash2 className="icon" />Remover {SECRETS[name]}</Button>)}
        </div>
        <p id="storage" className="muted">{s.persistent ? 'As credenciais ficam criptografadas pelo chaveiro do sistema.' : 'Nenhum chaveiro do sistema foi encontrado. Sem a opção abaixo, as credenciais valem só até fechar o app.'}</p>
        {!s.persistent && <label id="plain-row"><input name="plain" type="checkbox" defaultChecked={s.plain} /> Lembrar neste computador, sem criptografia</label>}
        <h3>Inspeção de código</h3>
        <Servers />
        <h3>Conhecimento salvo</h3>
        <p className="muted">Mapas de domínios, aprendizados e análises. Credenciais e rascunhos não são exportados.</p>
        <div className="row">
          <Button id="export" title="Arquivo JSON que pode ser importado em outra máquina" run={exportAs(false)}><Download className="icon" />Exportar backup</Button>
          <Button id="export-md" title="Arquivo de texto para ler ou compartilhar" run={exportAs(true)}><Download className="icon" />Exportar em Markdown</Button>
          <Button id="import" run={importFile}><Upload className="icon" />Importar</Button>
        </div>
        <div className="row end">
          <Button onClick={close}>Cancelar</Button>
          <Button variant="primary" type="submit" onClick={(e) => {
            // o Bitbucket precisa dos dois: o aviso sai no próprio campo, sem fechar a janela
            const f = e.currentTarget.form!.elements as unknown as Record<'bitbucketUser' | 'bitbucket', HTMLInputElement>;
            const email = f.bitbucketUser.value.trim(), token = f.bitbucket.value.trim() || s.bitbucket;
            f.bitbucketUser.setCustomValidity(token && !email ? 'Informe o e-mail da conta Atlassian.' : '');
            f.bitbucket.setCustomValidity(email && !token ? 'Informe o token de API.' : '');
          }}>Salvar</Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- Servidores de linguagem ----------
const FROM = { local: 'Encontrado na máquina', builtin: 'Pronto para usar', installed: 'Instalado pelo Strig' };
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
      <span className="muted">{s.blocked ? 'Precisa do bubblewrap' : s.from ? FROM[s.from] : s.installable ? 'Não instalado' : 'Não encontrado na máquina'}</span><span className="spacer" />
      {!s.from && s.installable && <ServerButton label="Instalar" title={`Baixar de ${s.origin}`} icon={<Download className="icon" />} run={() => api.installServer(s.name)} />}
      {s.from === 'installed' && <ServerButton label="Remover" title="Apagar a instalação feita pelo Strig" icon={<Trash2 className="icon" />} run={() => api.uninstallServer(s.name)} />}
    </div>
  );
}
function Servers() {
  const { data: info } = useQuery({ queryKey: ['sources'], queryFn: () => api.getSources(), meta: { toast: true }, staleTime: 0 });
  const [editing, setEditing] = useState(false);
  return <>
    {info && <p id="servers-note" className="muted">Sem servidor, a linguagem usa busca por texto no git.{info.sandbox ? ' Os servidores rodam sem rede e sem escrever nos seus arquivos.' : ' Instale o bubblewrap (bwrap) para isolar os servidores; sem ele, alguns ficam desativados.'}</p>}
    <div id="servers">{info?.servers.map((s) => <ServerRow key={s.name} {...s} />)}</div>
    <div className="row"><Button id="edit-sources" disabled={!info} onClick={() => setEditing(true)}><Pencil className="icon" />Editar ou importar fontes</Button></div>
    {editing && info && <EditSources info={info} onClose={() => setEditing(false)} />}
  </>;
}
function EditSources({ info, onClose }: { info: Sources; onClose: () => void }) {
  const [text, setText] = useState(info.text), [note, setNote] = useState(''), [error, setError] = useState('');
  return (
    <Dialog id="sources-dialog" className="w-[min(820px,94vw)]" title="Fontes de servidores de linguagem" onClose={onClose}>
      <p className="muted">Cada fonte diz para quais extensões vale (<code>ext</code>), que programas procurar na máquina (<code>local</code>) e, se puder ser instalada, de onde baixar: <code>url</code> com <code>integrity</code>, ou um módulo <code>go</code> com versão fixa. Em <code>command</code>, <code>{'{dir}'}</code> é a pasta instalada e <code>{'{node}'}</code>, o Node do app.</p>
      <Textarea id="sources-text" className="font-mono text-[12.5px]/normal" rows={20} spellCheck={false} aria-label="Fontes em JSON" value={text} onChange={(e) => setText(e.target.value)} />
      {note && <Banner text icon={Download} info><span id="sources-info">{note}</span></Banner>}
      {error && <p id="sources-error" className="error" role="alert">{error}</p>}
      <div className="row end">
        <Button id="sources-import" run={async () => {
          const r = await api.importSources();
          if (!r) return;
          setText(r.text);
          document.getElementById('sources-text')!.scrollTop = 0;
          setNote(`${plural(r.names.length, 'fonte importada', 'fontes importadas')}, no começo da lista: ${r.names.join(', ')}. Confira os endereços e comandos: eles vão baixar e executar programas na sua máquina. Nada vale antes de Salvar.`);
        }}><Upload className="icon" />Importar arquivo</Button>
        <Button id="sources-reset" onClick={() => {
          setText(info.defaults);
          setNote('Lista padrão carregada. Ela só vale depois de Salvar.');
        }}>Restaurar padrão</Button>
        <span className="spacer" />
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" run={async () => {
          try {
            saveInfo(await api.saveSources(text));
            onClose();
            toast('Fontes salvas.');
          } catch (e) {
            setError(errorText(e));
          }
        }}>Salvar</Button>
      </div>
    </Dialog>
  );
}
