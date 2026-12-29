import React from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Accessible, gloved-touch-friendly (>= 44x44px) arrow button for collapsing/expanding
 * major lab workflow sections and inner sub-sections.
 */
export function CollapseToggleButton({
  isOpen,
  onToggle,
  controlsId,
  label = 'mục này',
  variant = 'dark',
  className = ''
}) {
  const actionLabel = isOpen ? `Thu gọn ${label}` : `Mở rộng ${label}`;

  const variantClasses =
    variant === 'dark'
      ? 'bg-slate-800 hover:bg-slate-700 active:bg-slate-600 border-slate-700 text-slate-200 hover:text-white focus-visible:ring-teal-400'
      : 'bg-white hover:bg-slate-100 active:bg-slate-200 border-slate-200/90 text-slate-600 hover:text-slate-900 shadow-2xs focus-visible:ring-teal-600';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
      aria-expanded={Boolean(isOpen)}
      aria-controls={controlsId}
      aria-label={actionLabel}
      title={actionLabel}
      className={`no-print min-h-[44px] min-w-[44px] p-2.5 rounded-xl border flex items-center justify-center cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 flex-shrink-0 ${variantClasses} ${className}`}
    >
      <ChevronDown
        className={`w-4 h-4 sm:w-5 sm:h-5 motion-safe:transition-transform motion-safe:duration-200 ${
          isOpen ? 'rotate-0' : '-rotate-90'
        }`}
      />
    </button>
  );
}
