import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('projetos relacionados: cópias das branches escolhidas, sem segredos, só em tarefas que leem o repositório', async () => {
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

    g('branch', 'outra');
    g('checkout', '-q', 'outra');
    writeFileSync(join(dir, 'src/api.js'), 'export const rota = "/outra";\n');
    g('commit', '-qam', 'outra');
    g('checkout', '-q', '-');
    g('branch', 'gemea', 'outra');
    writeFileSync(join(dir, 'src/api.js'), 'não commitado\n');
    writeFileSync(join(dir, 'solto.txt'), 'fora do git\n');
    const read = (out, i) => readFileSync(join(out.dirs[i], 'src/api.js'), 'utf8');

    const task = { system: 'S', schema: {}, prompt: 'p', effort: 'low', cwd: '/x', tools: ['Read', 'Grep', 'Glob'] };
    const blind = { ...task, tools: [] }, plain = { ...task, cwd: undefined };
    assert.equal(await withRelated(blind, [{ dir, refs: [] }]), blind, 'sem ferramentas, nada muda');
    assert.equal(await withRelated(plain, [{ dir, refs: [] }]), plain);

    const out = await withRelated(task, [{ dir, refs: [] }, { dir: join(dir, 'não-existe'), refs: [] }]);
    assert.equal(out.dirs.length, 1, 'a pasta que falha fica de fora');
    const root = out.dirs[0];
    assert.ok(root.startsWith(cache), root);
    assert.equal(read(out, 0), 'export const rota = "/contas";\n', 'sem branch escolhida: o commit atual');
    assert.ok(!existsSync(join(root, '.env')), '.env sai');
    assert.ok(existsSync(join(root, '.env.example')), 'modelo fica');
    assert.ok(!existsSync(join(root, 'solto.txt')), 'fora do git não vai');
    assert.ok(out.system.startsWith('S') && out.system.includes(root));
    assert.equal((await withRelated(task, [{ dir, refs: [] }])).dirs[0], root, 'mesma cópia para o mesmo commit');

    const two = await withRelated(task, [{ dir, refs: ['outra', 'sumiu', 'gemea'] }]);
    assert.equal(two.dirs.length, 1, 'a que sumiu fica de fora; duas no mesmo commit, uma cópia');
    assert.equal(read(two, 0), 'export const rota = "/outra";\n');
    assert.ok(two.system.includes('outra') && !two.system.includes('sumiu'));
    const both = await withRelated(task, [{ dir, refs: ['outra', 'HEAD'] }]);
    assert.equal(both.dirs.length, 2, 'duas branches, duas cópias');
    for (const refs of [['sumiu'], ['--output=/tmp/x']]) assert.equal(read(await withRelated(task, [{ dir, refs }]), 0), 'export const rota = "/contas";\n', `${refs}: volta à versão atual`);

    await dropCopies();
    assert.ok(!existsSync(root), 'cópia apagada ao sair');
    assert.equal(dropCopies(), undefined, 'sem cópias, nada a esperar (senão o app não fecha)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(cache, { recursive: true, force: true });
  }
});
