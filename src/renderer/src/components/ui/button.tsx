import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';
import { toast } from '@/lib/toast';

export const buttonVariants = cva('inline-flex items-center justify-center gap-1.5 rounded-md cursor-pointer no-underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50 disabled:cursor-default', {
  variants: {
    variant: {
      default: 'border border-solid bg-card hover:bg-accent disabled:hover:bg-card aria-pressed:bg-accent-soft aria-pressed:border-primary',
      primary: 'border border-solid border-primary bg-primary text-primary-foreground font-semibold enabled:hover:brightness-110',
      ghost: 'border border-solid border-transparent hover:bg-accent',
      icon: 'border border-solid border-transparent text-muted-foreground hover:bg-accent',
      link: 'text-primary text-left hover:underline justify-start',
    },
    size: { default: 'px-2.5 py-[5px]', sm: 'px-2.5 py-[3px] whitespace-nowrap', icon: 'p-1.5', none: 'p-0' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

// `run` é uma ação demorada: o botão fica desabilitado enquanto ela dura, e o erro vira aviso.
export type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean; run?: (e: React.MouseEvent<HTMLButtonElement>) => Promise<unknown> };
export function Button({ className, variant, size, asChild = false, run, disabled, onClick, ...props }: ButtonProps) {
  const [busy, setBusy] = React.useState(false);
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      {...(!asChild && { type: 'button' as const, disabled: disabled || busy })}
      className={cn(buttonVariants({ variant, size: size ?? (variant === 'link' ? 'none' : variant === 'icon' ? 'icon' : 'default') }), className)}
      onClick={run ? async (e: React.MouseEvent<HTMLButtonElement>) => {
        setBusy(true);
        try {
          await run(e);
        } catch (err) {
          toast((err as Error).message, true);
        } finally {
          setBusy(false);
        }
      } : onClick}
      {...props}
    />
  );
}

// Botão só com ícone: o rótulo vira dica e nome acessível.
export const IconButton = ({ label, ...props }: ButtonProps & { label: string }) => <Button variant="icon" title={label} aria-label={label} {...props} />;
