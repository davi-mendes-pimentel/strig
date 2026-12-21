import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('projetos relacionados: cópia do último commit, sem segredos, só em tarefas que leem o repositório', async () => {
  const cache = mkdtempSync(join(tmpdir(), 'strig-cache-')), dir = mkdtempSync(join(tmpdir(), 'strig-rel-'));
  process.env.XDG_CACHE_HOME = cache; // antes de importar: o CACHE é lido ao carregar
  const { withRelated, dropCopies } = await import('../src/main/related.ts');
  const g = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  try {
    g('init', '-q');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/api.js'), 'export const rota = "/contas";\n');
    writeFileSync(join(dir, '.env'), 'SENHA=1\n');
    writeFileSync(join(dir, '.env.example'), 'SENHA=\n');
    g('add', '-A');
    g('commit', '-qm', 'base');
    writeFileSync(join(dir, 'src/api.js'), 'não commitado\n');
    writeFileSync(join(dir, 'solto.txt'), 'fora do git\n');

    const task = { system: 'S', schema: {}, prompt: 'p', effort: 'low', cwd: '/x', tools: ['Read', 'Grep', 'Glob'] };
    const blind = { ...task, tools: [] };
    assert.equal(await withRelated(blind, [dir]), blind, 'sem ferramentas, nada muda');
    const plain = { ...task, cwd: undefined };
    assert.equal(await withRelated(plain, [dir]), plain);

    const out = await withRelated(task, [dir, join(dir, 'não-existe')]);
    assert.equal(out.dirs.length, 1, 'a pasta que falha fica de fora');
    const root = out.dirs[0];
    assert.ok(root.startsWith(cache), root);
    assert.equal(readFileSync(join(root, 'src/api.js'), 'utf8'), 'export const rota = "/contas";\n', 'versão do commit');
    assert.ok(!existsSync(join(root, '.env')), '.env sai');
    assert.ok(existsSync(join(root, '.env.example')), 'modelo fica');
    assert.ok(!existsSync(join(root, 'solto.txt')), 'fora do git não vai');
    assert.ok(out.system.startsWith('S') && out.system.includes(root));
    assert.equal((await withRelated(task, [dir])).dirs[0], root, 'mesma cópia para o mesmo commit');

    await dropCopies();
    assert.ok(!existsSync(root), 'cópia apagada ao sair');
    assert.equal(dropCopies(), undefined, 'sem cópias, nada a esperar (senão o app não fecha)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(cache, { recursive: true, force: true });
  }
});
