import type { ReactNode } from "react";
import { Breadcrumbs } from "./Breadcrumbs";

export function ContentPage({ title, path, children, notice }: { title: string; path: string; children: ReactNode; notice?: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl">
      <Breadcrumbs items={[{ name: title, path }]} />
      <h1 className="mb-6 font-display text-step-3 font-extrabold text-ocean-900">{title}</h1>
      {notice && <div role="note" className="mb-6 rounded-ctl bg-warn-bg px-4 py-3 text-sm text-warn">{notice}</div>}
      <div className="max-w-prose space-y-4 text-ink-soft [&_a]:font-semibold [&_a]:text-ocean-700 [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-step-1 [&_h2]:font-bold [&_h2]:text-ink [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>
    </article>
  );
}
