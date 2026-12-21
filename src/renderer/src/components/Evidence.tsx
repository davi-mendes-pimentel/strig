// Cartão de um problema com o código apontado. Serve às brechas, ao código preciosista e à lista de problemas.
import { useQuery } from '@tanstack/react-query';
import type { Finding, FindingKind, Review } from '../../../shared/types.ts';
import { api } from '@/lib/api';
import { findingKey } from '@/lib/diff';
import { LABELS } from '@/lib/format';
import { languageOf } from '@/lib/highlight';
import { prKey } from '@/lib/queries';
import { useApp } from '@/lib/store';
import { FixButton, TalkButton } from './Fix';
import { CodeText, FileLink, Rich } from './text';
import { Chip, Tag } from './ui/badge';
import { tr } from '../../../shared/i18n.ts';

export const ofKind = (review: Review | null, kind: FindingKind) => (review?.findings ?? []).filter((f) => (f.kind ?? 'bug') === kind);
const MARGIN = 3, MAX_LINES = 60;

// O trecho apontado, com algumas linhas em volta. As linhas valem para a versão analisada: com commits novos, não é mostrado.
export function Snippet({ f }: { f: Pick<Finding, 'file' | 'line' | 'end'> }) {
  const pr = useApp((s) => s.pr)!, stale = useApp((s) => s.saved?.stale);
  const { data: text } = useQuery({ queryKey: prKey('code', f.file), queryFn: () => api.readCode(pr.id, { path: f.file }), enabled: !!f.line && !pr.unavailable && !stale });
  if (!text || !f.line || stale) return null;
  const line = f.line, end = Math.max(line, f.end ?? line), from = Math.max(1, line - MARGIN);
  const language = languageOf(f.file);
  return <pre className="merge-code evidence">{text.split(/\r?\n/).slice(from - 1, Math.min(end + MARGIN, from + MAX_LINES)).map((l, i) => <div key={i} className={from + i >= line && from + i <= end ? 'hit' : 'around'}><span className="line-no">{from + i}</span><CodeText text={l || ' '} language={language} /></div>)}</pre>;
}

export function FindingCard({ f, code }: { f: Finding; code?: boolean }) {
  const dismissed = useApp((s) => s.work.dismissed.includes(findingKey(f)));
  return (
    <article className={`card finding ${f.severity}`}>
      <div className="comment-head">
        <Tag className={f.severity}>{LABELS.severity[f.severity]}</Tag><strong><Rich text={f.title} /></strong>
        {code && f.label && <Chip>{f.label}</Chip>}{f.isNew && <Chip className="info">{tr('Novo')}</Chip>}{dismissed && <Chip>{tr('Dispensado')}</Chip>}
      </div>
      <FileLink path={f.file} line={f.line} title={tr('Ver no diff')} />
      {code && <Snippet f={f} />}
      <p><Rich text={f.detail} /></p><p><strong>{code ? tr('Como corrigir: ') : tr('Sugestão: ')}</strong><Rich text={f.suggestion} /></p>
      {!dismissed && <div className="row"><TalkButton f={f} /><FixButton f={f} /></div>}
    </article>
  );
}
