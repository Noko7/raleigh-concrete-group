import Image from "next/image";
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
                    <th key={col} scope="col" className="px-4 py-3 font-headline text-lg font-normal tracking-wide text-amber-light">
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
                          // A 2-column table needs no label: the row's first cell already says what it is.
                          data-label={feature.columns.length > 2 ? feature.columns[i] : undefined}
                          className="px-4 py-3 align-top text-slate-300 max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:font-headline max-md:before:text-sm max-md:before:tracking-wide max-md:before:text-amber-light max-md:before:content-[attr(data-label)]"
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
          <FeatureLinks links={feature.links} />
        </>
      );

    case "gallery":
      return (
        <ul className={`grid gap-4 ${feature.photos.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4"}`}>
          {feature.photos.map((photo) => (
            <li key={photo.src} className="h-full">
              <figure className="h-full overflow-hidden rounded-2xl border border-white/10 bg-white/5">
                <Image
                  src={photo.src}
                  alt={`Stamped concrete: ${photo.caption.toLowerCase()}`}
                  width={800}
                  height={600}
                  className="aspect-[4/3] h-auto w-full object-cover"
                  sizes={
                    feature.photos.length === 3
                      ? "(max-width: 640px) 100vw, 33vw"
                      : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                  }
                />
                <figcaption className="px-4 py-3 text-slate-200">{photo.caption}</figcaption>
              </figure>
            </li>
          ))}
        </ul>
      );

    case "cards":
      return (
        <>
          <div className={`grid gap-4 ${feature.cards.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            {feature.cards.map((card) => (
              <div key={card.title} className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <h3 className="mb-2 font-headline text-2xl text-ivory">{card.title}</h3>
                <p className="text-slate-300">{card.body}</p>
              </div>
            ))}
          </div>
          <FeatureLinks links={feature.links} />
        </>
      );
  }
}

function FeatureLinks({ links }: { links?: { label: string; href: string }[] }) {
  if (!links) return null;
  return (
    <div className="mt-5 flex flex-wrap gap-4 text-sm font-bold uppercase tracking-[0.12em] text-amber-light">
      {links.map((link) => (
        <Link key={link.href} href={link.href} className="transition hover:text-ivory">
          {link.label} <span aria-hidden="true">→</span>
        </Link>
      ))}
    </div>
  );
}
