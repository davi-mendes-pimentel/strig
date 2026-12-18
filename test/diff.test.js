import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePatch } from '../src/shared/patch.ts';
import { buildDiff, isSplit, isViewed, isSeenRow, rowsOf, searchDiff, seenCount, seenLines, whereIs, withSeen, withViewed } from '../src/renderer/src/lib/diff.ts';

const patch = '@@ -5,3 +5,3 @@\n a\n-let x = 1;\n+let x = 2;\n b\n@@ -20,2 +20,3 @@\n c\n+d\n e';
const pr = { files: [{ path: 'a.ts', status: 'modified', hash: 'h', patch, additions: 2, deletions: 1 }] };
const goals = [
  { id: 'g1', parts: [{ file: 'a.ts', start: 5, end: 7 }] },
  { id: 'g2', parts: [{ file: 'a.ts', start: 20, end: 22 }] },
];

test('linhas do diff: intervalos ocultos, revelados e par lado a lado', () => {
  const diff = buildDiff(pr, null, null, false), file = diff.files[0];
  const source = Array.from({ length: 30 }, (_, i) => `l${i + 1}`);
  const gaps = (rows) => rows.filter((r) => r.kind === 'gap').map((r) => [r.i, r.hidden]);
  assert.deepEqual(gaps(rowsOf(diff, file, { split: false, source })), [[0, 4], [1, 12], [2, 8]]);
  const open = rowsOf(diff, file, { split: false, source, shown: { 0: 4 } });
  assert.deepEqual(gaps(open), [[1, 12], [2, 8]]);
  assert.deepEqual(open.slice(0, 4).map((r) => r.right), [1, 2, 3, 4]);
  const pair = rowsOf(diff, file, { split: true, source }).find((r) => r.cells?.[0]?.type === 'del');
  assert.equal(pair.cells[1].text, 'let x = 2;');
  assert.deepEqual([pair.left, pair.right], [6, 6]);
  assert.equal(pair.cells[1].text.slice(pair.marks[1].start, pair.marks[1].end), '2');
});

test('busca: texto nos dois lados, símbolos pela declaração e sem repetir', () => {
  const p = '@@ -1,4 +1,7 @@\n class Caixa {\n-  total(a) {\n+  async total(a, b) {\n+    if (total) {\n+      return soma(TOTAL);\n+    }\n   }\n }';
  const big = { path: 'a-lock.json', status: 'modified', hash: 'l', omitted: 'arquivo gerado', patch: '@@ -1,1 +1,2 @@\n x\n+total' };
  const diff = buildDiff({ files: [big, { path: 'c.ts', status: 'modified', hash: 'h', patch: p, additions: 4, deletions: 1 }] }, null, null, false);
  const r = searchDiff(diff, ' Total ');
  assert.deepEqual(r.hits.map((h) => [h.file.path, h.side, h.line, h.at]), [['c.ts', 'LEFT', 2, 2], ['c.ts', 'RIGHT', 2, 8], ['c.ts', 'RIGHT', 3, 8], ['c.ts', 'RIGHT', 4, 18], ['a-lock.json', 'RIGHT', 2, 0]]);
  assert.deepEqual(r.symbols.map((s) => [s.name, s.kind, s.line, s.side]), [['total', 'método', 2, 'RIGHT']]);
  assert.deepEqual(searchDiff(diff, 'caixa').symbols.map((s) => s.kind), ['classe']);
  assert.deepEqual([searchDiff(diff, 'total', 2).hits.length, searchDiff(diff, 'total', 2).total], [2, 5]);
  assert.equal(searchDiff(diff, 't').total, 0);
  // um bloco que serve a dois problemas aparece duas vezes no diff, mas é uma ocorrência só
  const both = [{ id: 'a', parts: [{ file: 'a.ts', start: 20, end: 22 }] }, { id: 'b', parts: [{ file: 'a.ts', start: 20, end: 22 }] }];
  assert.equal(searchDiff(buildDiff(pr, null, both, false), 'let x').total, 2);
});

test('visto por problema: o arquivo só conta quando todas as partes foram vistas', () => {
  const diff = buildDiff(pr, null, goals, false), [one, two] = diff.files;
  assert.equal(diff.files.length, 2);
  const first = withViewed(diff, one, true, {});
  assert.ok(isViewed(one, first) && !isViewed(two, first) && !first['a.ts']);
  const both = withViewed(diff, two, true, first);
  assert.equal(both['a.ts'], 'h');
  const undone = withViewed(diff, one, false, both);
  assert.ok(!isViewed(one, undone) && isViewed(two, undone) && !undone['a.ts']);
});

test('modo inteligente e a posição do código de um TODO', () => {
  // [adições, remoções]: novo, removido, só ganhou linhas, só perdeu, renomeado sem mudança, mudou dos dois lados
  assert.deepEqual([[5, 0], [0, 5], [3, 0], [0, 2], [0, 0], [1, 1]].map(([additions, deletions]) => isSplit('smart', { additions, deletions })), [false, false, false, false, false, true]);
  assert.ok(isSplit('split', { additions: 5, deletions: 0 }) && !isSplit('unified', { additions: 1, deletions: 1 }));
  const hunks = parsePatch(patch), at = (code, start, side = 'RIGHT') => whereIs(hunks, { path: 'a.ts', code, start, end: start, side });
  assert.equal(at('let x = 2;', 6), 6);
  assert.equal(at('let x = 2;', 21), 6); // mudou de linha
  assert.equal(at('let x = 1;', 6, 'LEFT'), 6);
  assert.equal(at('sumiu', 6), null);
});

test('bloco visto: vale para os dois lados, acompanha o código e cai se o texto mudar', () => {
  const prWith = (p) => ({ files: [{ ...pr.files[0], patch: p }] }), open = (p, blank = false) => buildDiff(prWith(p), null, null, blank);
  const diff = open(patch), count = (d, blocks) => seenCount(d.files[0], seenLines(d, 'a.ts', blocks)).done;
  const one = withSeen(diff, 'a.ts', { old: [6], new: [6] }, true);
  assert.deepEqual(one, [{ path: 'a.ts', line: 6, patch: '-let x = 1;\n+let x = 2;' }]);
  assert.deepEqual(rowsOf(diff, diff.files[0], { split: true }).filter((r) => r.kind === 'line' && isSeenRow(seenLines(diff, 'a.ts', one), r)).map((r) => r.right), [6]);
  // vizinho marcado depois é outro bloco; marcar de novo não repete
  const two = withSeen(diff, 'a.ts', { old: [7], new: [6, 7] }, true, one);
  assert.equal(two.length, 2);
  assert.equal(withSeen(diff, 'a.ts', { old: [6], new: [6] }, true, two).length, 2);
  assert.deepEqual(seenCount(diff.files[0], seenLines(diff, 'a.ts', withSeen(diff, 'a.ts', { old: [], new: [21] }, true, one))), { done: 3, total: 3 });
  // desmarcar parte do bloco mantém o resto
  assert.deepEqual(withSeen(diff, 'a.ts', { old: [6], new: [] }, false, one).map((b) => b.patch), ['+let x = 2;']);
  assert.equal(count(open(patch.replace('-5,3 +5,3', '-9,3 +9,3')), one), 2); // mudou de lugar
  assert.equal(count(open(patch.replace('x = 2', 'x = 3')), one), 0);
  assert.equal(count(open(patch.replace('+let x', '+  let x')), one), 0); // recuo também é mudança
  // texto repetido em outro lugar não passa por visto
  const twice = '@@ -1,1 +1,3 @@\n+}\n a\n+}', brace = withSeen(open(twice), 'a.ts', { old: [], new: [1] }, true);
  assert.equal(count(open(twice), brace), 1);
  assert.equal(count(open('@@ -1,1 +1,4 @@\n+x\n+}\n a\n+}'), brace), 0);
  // com "Ocultar espaços", a linha mostrada vale pela removida e pela adicionada
  const spaces = open('@@ -1,2 +1,2 @@\n-a  b\n+a b\n-c\n+d', true), both = withSeen(spaces, 'a.ts', { old: [1], new: [1] }, true);
  assert.equal(both[0].patch, '-a  b\n+a b');
  assert.ok(isSeenRow(seenLines(spaces, 'a.ts', both), rowsOf(spaces, spaces.files[0], { split: false }).find((r) => r.kind === 'line')));
});
