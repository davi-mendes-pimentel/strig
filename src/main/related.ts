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

function copyOf(dir: string, sha: string) {
  const key = `${dir}\0${sha}`;
  if (!copies.has(key)) {
    const made = (async () => {
      await mkdir(CACHE, { recursive: true, mode: 0o700 });
      const home = await mkdtemp(join(CACHE, 'pr-rel-')), root = join(home, basename(dir));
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

// Só para tarefas que já leem o repositório: as outras recebem apenas o texto enviado.
export async function withRelated(task: Task, dirs: string[]): Promise<Task> {
  if (!task.cwd || !task.tools?.includes('Read') || !dirs.length) return task;
  const found = await Promise.all(dirs.map(async (dir) => {
    try {
      return (await copyOf(dir, (await git(dir, ['rev-parse', 'HEAD'])).trim())).root;
    } catch (e) {
      console.error('Projeto relacionado indisponível:', dir, (e as Error).message);
      return null;
    }
  }));
  const roots = found.filter((r): r is string => !!r);
  if (!roots.length) return task;
  const list = roots.map((r) => `- ${r}`).join('\n');
  return { ...task, dirs: roots, system: task.system + tr('\n\n<projetos_relacionados>\nA pessoa marcou estes outros projetos desta máquina como relacionados a este repositório. Você pode ler o último commit de cada um, só para consulta, com as mesmas ferramentas:\n{list}\nUse-os quando ajudar: para achar quem consome o que a PR muda (telas, clientes de API, outros serviços) ou de onde vem o que ela usa. Nos campos de arquivo e linha da resposta, use só arquivos deste repositório; cite os dos outros projetos no texto, com o nome do projeto e o caminho.\n</projetos_relacionados>', { list }) };
}

// Sem cópias, nada a esperar: quem chama só adia a saída do app quando há o que apagar.
export function dropCopies() {
  if (!copies.size) return undefined;
  const all = [...copies.values()];
  copies.clear();
  return Promise.all(all.map((p) => p.then(({ home }) => rm(home, { recursive: true, force: true }), () => {}))).then(() => {});
}
