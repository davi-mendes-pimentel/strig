// Aba Segurança: as brechas que o Claude apontou, com o código de cada uma.
import { ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useApp, useReview } from '@/lib/store';
import { FindingCard, ofKind } from './Evidence';
import { Banner, Empty, Rich } from './text';
import { tr } from '../../../shared/i18n.ts';

export function Security() {
  const review = useReview(), stale = useApp((s) => s.saved?.stale);
  const s = review?.security;
  if (!s) return <Empty icon={ShieldAlert} text={review ? tr('Esta análise é anterior à seção de segurança. Use "Analisar tudo de novo" ou "Analisar de novo" para o Claude procurar brechas.') : tr('Analise a PR para o Claude procurar brechas de segurança.')} />;
  const found = ofKind(review, 'security');
  return (
    <div id="security-body">
      <p className="lead"><Rich text={s.summary} /></p>
      {stale && <Banner text icon={TriangleAlert}>{tr('A PR mudou depois desta análise. Os trechos de código não aparecem, porque as linhas podem ser outras.')}</Banner>}
      <section><h2>{tr('Brechas (')}{found.length})</h2><div className="cards">{found.length ? found.map((f) => <FindingCard key={`${f.file}:${f.line}:${f.title}`} f={f} code />) : <Empty icon={ShieldCheck} text={tr('O Claude não encontrou brechas no que a PR altera.')} />}</div></section>
      {s.surfaces.length > 0 && <section><h2>{tr('Superfícies que a PR toca (')}{s.surfaces.length})</h2><ul className="facts card">{s.surfaces.map((x) => <li key={x.area + x.note}><strong>{x.area}</strong><span><Rich text={x.note} /></span></li>)}</ul></section>}
      <p className="muted">{tr('É uma leitura do código pelo Claude, não um teste de invasão. Ele pode errar e não consulta bases de vulnerabilidades conhecidas das bibliotecas.')}</p>
    </div>
  );
}
