import * as React from 'react';
import { cn } from 'cn';

type Props = React.ComponentProps<'span'>;
// Selo neutro; com `medium`, `info`, `ok`… na classe, ganha a cor correspondente (index.css).
export const Chip = ({ className, ...props }: Props) => <span className={cn('chip', className)} {...props} />;
// Etiqueta colorida pelo nível: low, medium, high, critical, added, removed, modified.
export const Tag = ({ className, ...props }: Props) => <span className={cn('tag', className)} {...props} />;
export const Count = ({ className, ...props }: Props) => <span className={cn('count', className)} {...props} />;
