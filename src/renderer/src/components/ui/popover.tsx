import * as React from 'react';
import { cn } from 'cn';
import { Popover as PopoverPrimitive } from 'radix-ui';

// Cartão flutuante preso a um ponto da tela (onde a pessoa clicou), sem roubar o foco.
export function PointPopover({ x, y, onClose, className, children, ...props }: { x: number; y: number; onClose: () => void } & React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const anchor = React.useRef({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
  anchor.current.getBoundingClientRect = () => new DOMRect(x, y, 0, 0);
  return (
    <PopoverPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={18}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={cn('z-40 max-h-[50vh] w-max max-w-[min(560px,92vw)] overflow-auto rounded-lg border border-solid bg-popover px-3.5 py-3 text-popover-foreground shadow-[0_6px_24px_rgb(0_0_0/.25)] outline-none', className)}
          {...props}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
