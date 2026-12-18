import Link from "next/link";

import { type PageFeature as Feature, pageFeatures } from "@/lib/page-features";

// The one section a page has that no other page does (src/lib/page-features.ts). Renders nothing for other paths.
export function PageFeature({ path }: { path: string }) {
  const feature = pageFeatures[path];
  if (!feature) return null;

  return (
    <section className="mx-auto w-full max-w-6xl px-4 pb-12 md:px-8">
      <h2 className="mb-3 font-headline text-4xl text-ivory">{feature.heading}</h2>
      <p className="mb-6 max-w-3xl text-lg text-slate-300">{feature.lead}</p>
      <FeatureBody feature={feature} />
    </section>
  );
}

function FeatureBody({ feature }: { feature: Feature }) {
  switch (feature.kind) {
    case "table":
      return (
        <>
          {/* A real table for Google's snippet; below md each row stacks into a card with its column names. */}
          <div className="rounded-2xl border border-white/10 bg-white/5">
            <table className="w-full border-collapse text-left max-md:block">
              <thead className="max-md:hidden">
                <tr className="border-b border-white/10">
                  {feature.columns.map((col) => (
                    <th key={col} scope="col" className="px-4 py-3 font-headline text-lg font-normal tracking-wide text-amber-accent">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 max-md:block">
                {feature.rows.map((row) => (
                  <tr key={row.join("|")} className="max-md:block max-md:px-4 max-md:py-3">
                    {row.map((cell, i) =>
                      i === 0 ? (
                        <th key={i} scope="row" className="px-4 py-3 align-top font-semibold text-ivory max-md:block max-md:p-0 max-md:pb-1">
                          {cell}
                        </th>
                      ) : (
                        <td
                          key={i}
                          data-label={feature.columns[i]}
                          className="px-4 py-3 align-top text-slate-300 max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:font-headline max-md:before:text-sm max-md:before:tracking-wide max-md:before:text-amber-accent max-md:before:content-[attr(data-label)]"
                        >
                          {cell}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {feature.links && (
            <div className="mt-5 flex flex-wrap gap-4 text-sm font-bold uppercase tracking-[0.12em] text-amber-accent">
              {feature.links.map((link) => (
                <Link key={link.href} href={link.href} className="transition hover:text-ivory">
                  {link.label} →
                </Link>
              ))}
            </div>
          )}
        </>
      );

    case "patterns":
      return (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {feature.looks.map((look) => (
            <a
              key={look.look}
              href={look.href}
              target="_blank"
              rel="noopener"
              className="group flex flex-col rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:border-amber-accent/60 hover:bg-amber-accent/5"
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-headline text-2xl text-ivory">{look.look}</h3>
                <span className="text-xl text-amber-accent opacity-70 transition group-hover:opacity-100" aria-hidden="true">
                  ↗
                </span>
              </div>
              <p className="mt-1 mb-4 text-slate-300">{look.suits}</p>
              <ul className="mt-auto flex flex-wrap gap-2">
                {look.patterns.map((name) => (
                  <li key={name} className="rounded-full border border-white/15 bg-black/30 px-3 py-1 text-sm text-slate-200">
                    {name}
                  </li>
                ))}
              </ul>
            </a>
          ))}
        </div>
      );

    case "cards":
      return (
        <div className="grid gap-4 md:grid-cols-3">
          {feature.cards.map((card) => (
            <div key={card.title} className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <h3 className="mb-2 font-headline text-2xl text-ivory">{card.title}</h3>
              <p className="text-slate-300">{card.body}</p>
            </div>
          ))}
        </div>
      );
  }
}
