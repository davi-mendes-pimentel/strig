import * as React from 'react';
import { cn } from 'cn';
import { Dialog as DialogPrimitive } from 'radix-ui';

// Janela modal. Clicar fora não fecha: há texto digitado em quase todas.
export function Dialog({ title, onClose, className, children, ...props }: { title: React.ReactNode; onClose: () => void } & Omit<React.ComponentProps<typeof DialogPrimitive.Content>, 'title'>) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onInteractOutside={(e) => e.preventDefault()}
          className={cn('dialog fixed top-1/2 left-1/2 z-50 max-h-[88vh] w-[min(560px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-[10px] border border-solid bg-card p-[22px] outline-none', className)}
          {...props}
        >
          <DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
