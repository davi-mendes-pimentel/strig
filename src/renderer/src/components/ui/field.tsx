import * as React from 'react';
import { cn } from 'cn';

const base = 'rounded-md border border-solid bg-card px-2.5 py-[5px] disabled:opacity-50';
export const Input = ({ className, ...props }: React.ComponentProps<'input'>) => <input className={cn(base, className)} {...props} />;
export const Textarea = ({ className, ...props }: React.ComponentProps<'textarea'>) => <textarea className={cn(base, 'my-1 block w-full resize-y py-2', className)} {...props} />;
export const Select = ({ className, ...props }: React.ComponentProps<'select'>) => <select className={cn(base, className)} {...props} />;
