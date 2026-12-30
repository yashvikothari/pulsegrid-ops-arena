import type { ReactNode } from 'react';

export function PageHeader({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 space-y-2">
      <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">{title}</h1>
      <p className="max-w-3xl text-sm text-slate-300 sm:text-base">{intro}</p>
      {children}
    </header>
  );
}

export function ComingSoon({ what }: { what: string }) {
  return (
    <p className="rounded-lg bg-slate-900 p-3 text-sm text-slate-400 border border-dashed border-slate-700">
      {what}
    </p>
  );
}
