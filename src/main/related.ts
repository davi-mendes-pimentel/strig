// Outros projetos desta máquina que o Claude pode consultar junto com um repositório. Ele lê uma cópia do último commit
// de cada um, como faz com a PR: arquivos fora do git (.env, node_modules) não vão, e os que costumam guardar segredos são tirados.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { git, listFiles, snapshot } from './git.ts';
import { CACHE } from './inspect.ts';
import { SECRET } from './local.ts';
import type { Task } from './types.ts';
import { tr } from '../shared/i18n.ts';

const copies = new Map<string, Promise<{ home: string; root: string }>>(); // por pasta e commit, enquanto o app estiver aberto

function copyOf(dir: string, sha: string, name: string) {
  const key = `${dir}\0${sha}`;
  if (!copies.has(key)) {
    const made = (async () => {
      await mkdir(CACHE, { recursive: true, mode: 0o700 });
      const home = await mkdtemp(join(CACHE, 'pr-rel-')), root = join(home, name);
      try {
        await snapshot(dir, sha, root);
        await Promise.all((await listFiles(dir, sha)).filter((p) => SECRET.test(p)).map((p) => rm(join(root, p), { force: true })));
      } catch (e) {
        await rm(home, { recursive: true, force: true });
        throw e;
      }
      return { home, root };
    })();
    made.catch(() => copies.delete(key));
    copies.set(key, made);
  }
  return copies.get(key)!;
}

export const MAX_REFS = 5;
// O commit de uma branch ou tag do clone; null se ela não existir mais. Nomes com "-" na frente seriam lidos como opção do git.
const commitOf = (dir: string, ref: string) => (ref.startsWith('-') ? Promise.resolve(null) : git(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then((s) => s.trim(), () => null));

// As versões de um projeto: as branches escolhidas na PR que ainda existem; sem nenhuma, a versão atual da pasta.
async function versionsOf({ dir, refs }: { dir: string; refs: string[] }) {
  const found = (await Promise.all(refs.slice(0, MAX_REFS).map(async (ref) => ({ ref, sha: await commitOf(dir, ref) })))).filter((v) => v.sha);
  if (!found.length) found.push({ ref: 'HEAD', sha: (await git(dir, ['rev-parse', 'HEAD'])).trim() });
  return Promise.all(found.map(async ({ ref, sha }) => {
    const name = basename(dir) + (ref === 'HEAD' ? '' : `@${ref.replace(/[^\w.-]+/g, '-')}`);
    return { root: (await copyOf(dir, sha!, name)).root, label: `${basename(dir)}, ${ref === 'HEAD' ? tr('versão atual da pasta') : ref}` };
  }));
}

// Só para tarefas que já leem o repositório: as outras recebem apenas o texto enviado.
export async function withRelated(task: Task, projects: { dir: string; refs: string[] }[]): Promise<Task> {
  if (!task.cwd || !task.tools?.includes('Read') || !projects.length) return task;
  const found = await Promise.all(projects.map((p) => versionsOf(p).catch((e) => {
    console.error('Projeto relacionado indisponível:', p.dir, (e as Error).message);
    return [];
  })));
  const list = [...new Map(found.flat().map((v) => [v.root, v])).values()]; // duas branches no mesmo commit: uma cópia só
  if (!list.length) return task;
  return { ...task, dirs: list.map((v) => v.root), system: task.system + tr('\n\n<projetos_relacionados>\nA pessoa marcou estes outros projetos desta máquina como relacionados a este repositório. Você pode ler estas versões deles, só para consulta, com as mesmas ferramentas:\n{list}\nUse-as quando ajudar: para achar quem consome o que a PR muda (telas, clientes de API, outros serviços) ou de onde vem o que ela usa. Nos campos de arquivo e linha da resposta, use só arquivos deste repositório; cite os dos outros projetos no texto, com o nome do projeto, a branch e o caminho.\n</projetos_relacionados>', { list: list.map((v) => `- ${v.root} (${v.label})`).join('\n') }) };
}

// Sem cópias, nada a esperar: quem chama só adia a saída do app quando há o que apagar.
export function dropCopies() {
  if (!copies.size) return undefined;
  const all = [...copies.values()];
  copies.clear();
  return Promise.all(all.map((p) => p.then(({ home }) => rm(home, { recursive: true, force: true }), () => {}))).then(() => {});
}
