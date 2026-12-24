import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanGroup, groupId, groupTask, sameItem } from '../src/main/group.ts';

const pr = (repo, number, path) => ({ repo, number, title: `t${number}`, author: 'a', head: 'h', base: 'main', body: 'b', files: [{ path, status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+x' }] });

test('análise em grupo: mesma seleção, mesmo grupo; resposta só com PRs do grupo; cópias como pastas', () => {
  const a = { repo: 'acme/api', number: 1 }, b = { repo: 'acme/web', number: 7 };
  assert.equal(groupId([a, b]), groupId([{ ...b, repo: 'ACME/web' }, a]), 'ordem e maiúsculas não importam');
  assert.notEqual(groupId([a, b]), groupId([a, { ...b, number: 8 }]));
  assert.ok(sameItem({ repo: 'Acme/Api', number: 1 }, a) && !sameItem({ repo: 'acme/api', branch: 'x' }, a));

  const items = [{ ...a, title: 't', sha: '1' }, { ...b, title: 't', sha: '2' }];
  const f = (pr) => ({ pr, title: 'x', detail: 'd', suggestion: 's', severity: 'high', file: 'f', line: 1, domain: 'd' });
  const g = cleanGroup({ summary: 's', order: 'o', risk: 'enorme', findings: [f(1), f(2), f(3), f(0), f(1.5), { pr: 1 }] }, items);
  assert.deepEqual(g.findings.map((x) => x.pr), [0, 1], 'índices de 1 em diante viram posições; fora do grupo saem');
  assert.equal(g.risk, 'medium', 'risco desconhecido vira médio');

  const plain = groupTask([pr('acme/api', 1, 'src/rota.ts'), pr('acme/web', 7, 'src/tela.tsx')]);
  assert.ok(!plain.cwd && !plain.tools && plain.prompt.includes('<pr indice="2">') && plain.prompt.includes('src/tela.tsx'));
  const read = groupTask([pr('acme/api', 1, 'a'), pr('acme/web', 7, 'b')], ['/c/1-api', '/c/2-web']);
  assert.equal(read.cwd, '/c/1-api');
  assert.deepEqual(read.dirs, ['/c/2-web']);
  assert.ok(read.prompt.includes('<pasta>/c/2-web</pasta>') && read.tools.includes('Read'));
});
