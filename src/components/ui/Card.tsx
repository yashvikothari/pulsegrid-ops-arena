import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-xl bg-slate-900 p-4 ring-1 ring-slate-800 sm:p-5', className)}
      {...rest}
    />
  );
}
