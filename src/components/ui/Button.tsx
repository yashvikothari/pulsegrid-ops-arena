import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'md' | 'sm';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:bg-slate-700 disabled:text-slate-400',
  secondary:
    'bg-slate-800 text-slate-100 ring-1 ring-inset ring-slate-600 hover:bg-slate-700 disabled:text-slate-500',
  ghost: 'text-slate-200 hover:bg-slate-800 disabled:text-slate-500',
  danger: 'bg-rose-600 text-white hover:bg-rose-500 disabled:bg-slate-700 disabled:text-slate-400',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

/** Touch-friendly button. Both sizes keep a 44 px minimum target (R3.5). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed',
        size === 'md' ? 'px-4 text-sm' : 'px-3 text-xs',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    />
  );
});
