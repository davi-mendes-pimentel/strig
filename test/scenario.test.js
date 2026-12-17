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
