import React from 'react';

interface HoverTipProps {
  label: string;
  placement?: 'bottom' | 'right' | 'top';
  align?: 'center' | 'left' | 'right';
  children: React.ReactNode;
}

/**
 * Lightweight hover popup tooltip wrapper for compact icon-only controls.
 */
export const HoverTip: React.FC<HoverTipProps> = ({
  label,
  placement = 'bottom',
  align = 'center',
  children,
}) => {
  const posClass =
    placement === 'right'
      ? 'left-full top-1/2 -translate-y-1/2 ml-2'
      : placement === 'top'
        ? align === 'right'
          ? 'bottom-full right-0 mb-1.5'
          : align === 'left'
            ? 'bottom-full left-0 mb-1.5'
            : 'bottom-full left-1/2 -translate-x-1/2 mb-1.5'
        : align === 'right'
          ? 'top-full right-0 mt-1.5'
          : align === 'left'
            ? 'top-full left-0 mt-1.5'
            : 'top-full left-1/2 -translate-x-1/2 mt-1.5';

  return (
    <div className="relative group/tip inline-flex shrink-0">
      {children}
      <div
        role="tooltip"
        className={`pointer-events-none absolute ${posClass} z-50 px-2 py-1 rounded-md bg-zinc-900/95 border border-zinc-700 text-zinc-100 text-[10px] font-semibold tracking-wide shadow-xl whitespace-nowrap opacity-0 scale-95 transition-all duration-150 group-hover/tip:opacity-100 group-hover/tip:scale-100 group-focus-within/tip:opacity-100 group-focus-within/tip:scale-100 hidden sm:block`}
      >
        {label}
      </div>
    </div>
  );
};
