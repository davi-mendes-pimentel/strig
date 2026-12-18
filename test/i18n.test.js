import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import EN from '../src/shared/en.ts';
import { setLang, tr } from '../src/shared/i18n.ts';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('idioma: todo texto em tr() tem tradução com os mesmos marcadores', () => {
  const keys = new Set();
  for (const f of files('src')) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)) keys.add(JSON.parse(`"${m[1].replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`));
  }
  assert.ok(keys.size > 1000, `só ${keys.size} textos encontrados`);
  const missing = [...keys].filter((k) => !(k in EN));
  assert.deepEqual(missing, []);
  const wrong = Object.entries(EN).filter(([pt, en]) => vars(pt) !== vars(en));
  assert.deepEqual(wrong, []);
});

test('idioma: tr troca o texto e preenche os marcadores', () => {
  try {
    assert.equal(tr('Visto'), 'Visto');
    setLang('en');
    assert.equal(tr('Visto'), 'Seen');
    assert.equal(tr('PR #{number}: {title}', { number: 7, title: 'a {title} b' }), 'PR #7: a {title} b');
    assert.equal(tr('Texto que não está no dicionário'), 'Texto que não está no dicionário');
    setLang('xx');
    assert.equal(tr('Visto'), 'Visto');
  } finally {
    setLang('pt');
  }
});

// Os prompts são montados ao carregar o módulo, então o idioma vem antes, num processo à parte.
test('idioma: em inglês, os pedidos ao Claude saem em inglês', () => {
  const code = `
    const { setLang } = await import('./src/shared/i18n.ts'); setLang('en');
    const a = await import('./src/main/analyze.ts'), c = await import('./src/main/chat.ts');
    const chat = c.chatTask({ repo: 'r', title: 't', body: '', files: [] }, undefined, [{ question: 'q' }]);
    console.log(JSON.stringify({ system: a.SYSTEM, update: a.UPDATE_SYSTEM, schema: JSON.stringify(a.SCHEMA), chat: chat.system + chat.prompt }));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { encoding: 'utf8' }));
  assert.match(out.system, /^You are a senior engineer/);
  assert.match(out.update, /This is an update of an analysis/);
  for (const [name, text] of Object.entries(out)) assert.doesNotMatch(text, /português|Você |Escreva |não /, name);
});
