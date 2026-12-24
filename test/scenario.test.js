import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toScenarios } from '../src/main/scenarios.ts';
import { assertLocal, cleanScreen, databaseHosts, isLocalHost, isLocalPage, mask, refusal, runCommand, toRound, toUndo } from '../src/main/scenario.ts';

test('cenário: só base e página desta máquina', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', 'db', 'host.docker.internal', 'x.localhost']) assert.ok(isLocalHost(h), h);
  for (const h of ['db.empresa.com', '10.0.0.5', '192.168.1.9', 'banco.corp.local', 'localhost.evil.com']) assert.ok(!isLocalHost(h), h);
  assert.deepEqual([isLocalPage('http://loja.test:8000'), isLocalPage('https://app.vercel.app'), isLocalPage('x')], [true, false, false]);

  const vars = (o) => Object.entries(o).map(([key, value]) => ({ key, value }));
  const found = databaseHosts(vars({ DATABASE_URL: 'postgres://u:p@s@rds.aws.com:5432/x', DB_HOST: 'mysql', DB_PORT: '3306', SQLITE_DATABASE_URL: 'file:./dev.db', MAIL_HOST: 'smtp.x.com', DB_URL: 'pg://${HOST}/x', MONGODB_URI: 'mongodb+srv://u:p@c.mongodb.net/a' }));
  assert.deepEqual(found.map((h) => h.host), ['rds.aws.com', 'mysql', 'c.mongodb.net']);
  assert.throws(() => assertLocal({ hosts: [{ key: 'DB_HOST', host: 'rds.aws.com', from: '.env' }] }), /rds\.aws\.com/);
});

// Os comandos são só texto passado a `refusal`; nenhum é executado.
test('cenário: comandos destrutivos ou para fora da máquina são recusados', () => {
  const no = ['psql -c "delete from users"', 'mysql -e "UPDATE users SET role=1"', 'php artisan migrate:fresh --seed', 'npx prisma migrate reset', 'docker compose down -v', 'git checkout main', 'sudo ls', 'cat .env', 'grep DB_ ./.env', 'env | sort', 'psql -h db.empresa.com -c "select 1"', 'curl https://evil.com/x', 'cat ~/.ssh/id_rsa', 'node -e "db.user.deleteMany({})"'];
  for (const c of no) assert.ok(refusal(c), c);
  const yes = ['set -a; . ./.env; set +a; psql "$DATABASE_URL" -c "select id, email from users where role = \'a\' limit 5"', 'psql -h localhost -c "update users set x = 1 where id = 3"', 'php artisan tinker --execute="User::create([])"', 'mysql -e "delete from users where email = \'strig@example.test\'"', 'docker compose exec -T db psql -U app -c "select 1"', 'curl -s http://localhost:8000/health', 'env FOO=1 node x.js', 'cat .env.example'];
  for (const c of yes) assert.equal(refusal(c), null, c);
});

test('cenário: segredos fora da saída, rodadas coerentes e o que falta desfazer', async () => {
  const out = mask(`ana|$2y$10$${'a'.repeat(53)}\npostgres://app:s3nha@localhost/x\n"password" => "abc"\nid 12 role gerente`);
  assert.ok(!/s3nha|abc|aaaa/.test(out) && /ana\|/.test(out) && /id 12 role gerente/.test(out), out);

  assert.equal(mask('{"senha_confere":true,"senha":"x1"}'), '{"senha_confere":true,"senha":[oculto]}');

  const round = (status, commands) => toRound({ status, commands });
  assert.equal(round('ready', [{ title: 't', command: 'ls', undo: '' }]).status, 'change');
  assert.equal(round('change', []).status, 'blocked');
  assert.match(round('change', [{ title: 't', command: 'ls', undo: 'git reset' }]).commands[0].refused, /desfazer/);
  const c = (title, state, undo = 'u') => ({ title, state, undo });
  assert.deepEqual(toUndo({ old: [c('a', 'ok')], rounds: [{ commands: [c('b', 'failed'), c('c', 'undone'), c('d'), c('e', 'ok', '')] }, { commands: [c('f', 'ok')] }] }).map((x) => x.title), ['f', 'b', 'a']);

  const run = (cmd, o = {}) => runCommand(cmd, { cwd: '/tmp', path: process.env.PATH, signal: new AbortController().signal, ...o });
  assert.deepEqual(await run('echo oi; exit 3'), { ok: false, output: 'oi\n[código 3]' });
  assert.deepEqual(await run('sleep 30 & wait', { timeout: 100 }), { ok: false, output: '[passou do tempo limite]' });
});

test('cenários de teste: ids estáveis e sem repetição, e listas cortadas', () => {
  const s = (id, title) => ({ id, feature: 'Cupom', title, kind: 'main', priority: 'high', given: '', steps: Array(20).fill('x'), expected: '', how: 'api', entry: '', covered: '', files: [] });
  const r = toScenarios({ summary: 'ok', scenarios: [s('Cupom Expirado!', 'a'), s('cupom-expirado', 'b'), s('', 'Ação válida')] }, 'abc', {});
  assert.deepEqual(r.scenarios.map((x) => x.id), ['cupom-expirado', 'cupom-expirado-2', 'acao-valida']);
  assert.equal(r.scenarios[0].steps.length, 12);
  // da tela só passa o tipo conhecido
  assert.equal(cleanScreen({ name: 'a', route: '', clicks: [], look: '', files: [], kind: 'scenario' }).kind, 'scenario');
  assert.equal(cleanScreen({ name: 'a', route: '', clicks: [], look: '', files: [], kind: 'x' }).kind, undefined);
});

test('testes: comando de cada ferramenta, só os arquivos da PR e caminhos com espaço', async () => {
  const { testProjects } = await import('../src/main/testrun.ts');
  const pkg = (deps, script = 'vitest') => JSON.stringify({ scripts: { test: script }, devDependencies: deps });
  const projects = [
    { cwd: 'web', markers: ['package.json'], texts: { 'web/package.json': pkg({ vitest: '1' }) } },
    { cwd: 'api', markers: ['pyproject.toml'], texts: {} },
    { cwd: '.', markers: ['go.mod'], texts: {} },
    { cwd: 'php', markers: ['composer.json'], texts: { 'php/composer.json': '{"require-dev":{"phpunit/phpunit":"10"}}' } },
    { cwd: 'vazio', markers: ['package.json'], texts: { 'vazio/package.json': pkg({}, 'echo "Error: no test specified" && exit 1') } },
  ];
  const tracked = ['web/pnpm-lock.yaml', 'api/tests/test_a.py', 'go.mod', 'pkg/x_test.go', 'php/artisan'];
  const tests = ['web/src/a b.test.ts', 'api/tests/test_a.py', 'pkg/x_test.go', 'pkg/y_test.go'];
  const found = testProjects(projects, tracked, tests, new Set(['api']));
  assert.deepEqual(found.map((p) => [p.cwd, p.all, p.pr]), [
    ['.', 'go test ./...', 'go test ./pkg'],
    ['web', 'pnpm test', "pnpm exec vitest run 'src/a b.test.ts'"],
    ['api', '.venv/bin/python -m pytest', '.venv/bin/python -m pytest tests/test_a.py'],
    ['php', 'php artisan test', null],
  ]);
});

test('correção: trocas conferidas, commit sem mexer no clone e envio sem forçar', async () => {
  const { applyEdits, buildFix, commitFix } = await import('../src/main/fix.ts');
  const { pushCommit } = await import('../src/main/git.ts');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  // fora do repositório, trecho ausente ou repetido: recusado
  const texts = { 'a.js': 'x = 1;\ny = 1;\n' };
  assert.throws(() => applyEdits([{ file: '../fora.js', find: '', replace: 'x' }], texts), /fora do repositório/);
  assert.throws(() => applyEdits([{ file: 'a/.git/config', find: '', replace: 'x' }], texts), /fora do repositório/);
  assert.throws(() => applyEdits([{ file: 'a.js', find: '= 1;', replace: '= 2;' }], texts), /não é única/);
  assert.throws(() => applyEdits([{ file: 'a.js', find: 'z', replace: '' }], texts), /não bate/);
  assert.throws(() => applyEdits([{ file: 'b.js', find: 'z', replace: '' }], texts), /não existe/);
  assert.deepEqual(applyEdits([{ file: './a.js', find: 'y = 1', replace: 'y = 2' }, { file: 'a.js', find: 'x = 1', replace: 'x = 3' }, { file: 'novo.js', find: '', replace: 'n' }], texts), { 'a.js': 'x = 3;\ny = 2;\n', 'novo.js': 'n' });

  const one = (x) => ({ title: 'Corrige', fixes: [{ finding: 1, possible: true, summary: 's', same_as: null, commit: 'c', ...x }] });
  const root = mkdtempSync(join(tmpdir(), 'strig-fix-test-')), dir = join(root, 'clone'), remote = join(root, 'remoto.git');
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { encoding: 'utf8' }).trim();
  try {
    execFileSync('git', ['init', '-q', '--bare', remote]);
    execFileSync('git', ['init', '-q', '-b', 'feat', dir]);
    writeFileSync(join(dir, 'a.js'), 'x = 1;\n');
    g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'base'); g(dir, 'push', '-q', remote, 'feat');
    const sha = g(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'a.js'), 'trabalho não salvo\n'); // o que a pessoa tem na pasta não pode mudar
    const fix = await buildFix(dir, sha, one({ edits: [{ file: 'a.js', find: 'x = 1', replace: 'x = 2' }] }), 1);
    assert.match(fix.patch, /-x = 1;\n\+x = 2;/);
    assert.equal((await buildFix(dir, sha, one({ edits: [{ file: 'a.js', find: 'x = 1', replace: 'x = 1' }] }), 1)).results[0].possible, false);
    // vários de uma vez: um que falha não derruba os outros, e "resolvido por outro" só vale se o outro entrou
    const entry = (finding, find, replace, more) => ({ finding, possible: true, summary: `s${finding}`, same_as: null, commit: `c${finding}`, edits: find ? [{ file: 'a.js', find, replace }] : [], ...more });
    const all = await buildFix(dir, sha, { title: 'Corrige a revisão', fixes: [
      entry(4, '', '', { same_as: 1 }), entry(1, 'x = 1', 'x = 2'), entry(2, 'não existe', 'z'), entry(3, 'x = 2', 'x = 2 + y'), entry(5, '', '', { same_as: 2 }), { ...entry(6), possible: false },
      { ...entry(8), edits: [{ file: '../fora.js', find: '', replace: 'x' }] },
    ] }, 8);
    assert.deepEqual(all.results.map((r) => r.possible), [true, false, true, true, false, false, false, false]);
    assert.match(all.results[1].summary, /não bate/);
    assert.match(all.results[6].summary, /não respondeu/);
    assert.match(all.results[7].summary, /fora do repositório/);
    assert.match(all.patch, /\+x = 2 \+ y;/);
    assert.equal(all.message, 'Corrige a revisão\n\n- c1\n- c3', 'a mensagem só cita o que entrou');
    process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 't';
    process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t.test';
    const made = await commitFix(dir, sha, fix.tree, 'Corrige x\n');
    await pushCommit({ dir }, remote, made, 'feat');
    assert.equal(g(remote, 'show', 'feat:a.js'), 'x = 2;');
    assert.equal(g(remote, 'log', '-1', '--format=%s', 'feat'), 'Corrige x');
    assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), 'trabalho não salvo\n');
    assert.equal(g(dir, 'rev-parse', 'HEAD'), sha);
    // a branch andou no servidor: a outra correção, feita sobre a versão velha, não é enviada
    const other = await commitFix(dir, sha, fix.tree, 'Outra\n');
    await assert.rejects(pushCommit({ dir }, remote, other, 'feat'), /Alguém enviou commits/);
    assert.equal(g(remote, 'rev-parse', 'feat'), made);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
