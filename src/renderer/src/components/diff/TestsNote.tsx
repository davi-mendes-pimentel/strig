// Resumo no topo da aba Testes: o que eles verificam, o que mudou neles e o que ficou sem teste.
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { testChanges } from '../../../../shared/patch.ts';
import type { Diff } from '@/lib/diff';
import { plural } from '@/lib/format';
import { useImpact } from '@/lib/queries';
import { goTo, useApp, useReview } from '@/lib/store';
import { Banner, Chevron, Rich } from '../text';
import { Tag } from '../ui/badge';
import { Button } from '../ui/button';

const VERDICT = { none: ['Sem testes', 'high'], weak: ['Testes fracos', 'high'], partial: ['Cobertura parcial', 'medium'], good: ['Testes adequados', 'low'] };
const Go = ({ path, line, text = path }: { path: string; line?: number | null; text?: string }) => <Button variant="link" title={path} onClick={() => goTo(path, line)}>{text}</Button>;
const Fold = ({ title, rows }: { title: string; rows: ReactNode[] }) => rows.length > 0 && <details><summary><Chevron />{title}</summary><ul>{rows.map((r, i) => <li key={i}>{r}</li>)}</ul></details>;

// Vem do mapa de impacto, local e sem IA. Só diz que nenhum teste cita o nome: a cobertura pode ser indireta.
function Uncovered() {
  const list = useImpact().data?.symbols.filter((s) => !s.uses.some((u) => u.test)) ?? [];
  return <Fold title={`${plural(list.length, 'símbolo alterado que nenhum teste cita', 'símbolos alterados que nenhum teste cita')} diretamente`} rows={list.map((s) => <><Go path={s.path} line={s.line} text={s.name} /><span className="muted"> {s.path}</span></>)} />;
}

export function TestsNote({ diff }: { diff: Diff }) {
  const pr = useApp((s) => s.pr)!, review = useReview(), t = review?.tests;
  const { files, added, removed, skipped, asserts } = useMemo(() => {
    const all = pr.files.filter((f) => f.test).map((f) => ({ path: f.path, ...testChanges(diff.prHunks[f.path]) }));
    const pick = <T,>(of: (f: (typeof all)[number]) => T[]) => all.flatMap((f) => of(f).map((c) => ({ ...c, path: f.path })));
    return { files: all.length, added: pick((f) => f.added), removed: pick((f) => f.removed), skipped: pick((f) => f.skipped), asserts: all.reduce((n, f) => n + f.asserts, 0) };
  }, [pr, diff]);
  return (
    <section className="card tests-note">
      <div className="comment-head"><h2>Resumo dos testes</h2>{t && <Tag className={VERDICT[t.verdict]?.[1]}>{VERDICT[t.verdict]?.[0] ?? t.verdict}</Tag>}</div>
      {t ? <><p><Rich text={t.summary} /></p><p><strong>A ideia está certa? </strong><Rich text={t.approach} /></p></>
        : <p className="muted">{review ? 'Esta análise é anterior à avaliação de testes. Analise de novo para o Claude avaliar a estratégia.' : 'Analise a PR para o Claude avaliar se a estratégia de testes está certa.'}</p>}
      {!!t?.gaps.length && <><h3>O que falta testar</h3><ul>{t.gaps.map((g) => <li key={g.file + g.what}><Rich text={g.what} /> <Go path={g.file} /><div className="muted">Sugestão: <Rich text={g.suggestion} /></div></li>)}</ul></>}
      <h3>O que mudou nos testes</h3>
      <p>{files ? `${plural(added.length, 'caso novo', 'casos novos')}, ${plural(removed.length, 'removido', 'removidos')} e ${plural(Math.abs(asserts), 'verificação', 'verificações')} a ${asserts < 0 ? 'menos' : 'mais'}, em ${plural(files, 'arquivo', 'arquivos')}.` : 'A PR não altera nenhum arquivo de teste.'}</p>
      {skipped.length > 0 && <Banner icon={TriangleAlert}><strong>Testes pulados ou isolados</strong><ul>{skipped.map((s) => <li key={`${s.path}:${s.line}`}><Go path={s.path} line={s.line} text={s.text.slice(0, 120)} /></li>)}</ul></Banner>}
      <Fold title={plural(added.length, 'caso novo', 'casos novos')} rows={added.map((c) => <Go path={c.path} line={c.line} text={c.name} />)} />
      <Fold title={plural(removed.length, 'caso removido', 'casos removidos')} rows={removed.map((c) => <Go path={c.path} text={c.name} />)} />
      {!pr.unavailable && <Uncovered />}
    </section>
  );
}
