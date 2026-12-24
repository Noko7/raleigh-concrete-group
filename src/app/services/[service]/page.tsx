import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ServicePage } from "@/components/service-page";
import { getService, serviceSlugs } from "@/lib/site-data";

type PageProps = {
  params: Promise<{ service: string }>;
};

export function generateStaticParams() {
  return serviceSlugs.map((service) => ({ service }));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { service } = await params;
  const content = getService(service);

  if (!content) {
    return { title: "Service Not Found" };
  }

  // `absolute`: metaTitle is the whole title, and the layout template would append the brand again.
  return {
    title: { absolute: content.metaTitle },
    description: content.metaDescription,
    alternates: { canonical: `/services/${content.slug}` },
    openGraph: {
      title: content.metaTitle,
      description: content.metaDescription,
      images: [content.image],
      type: "website",
    },
  };
}

export default async function ServiceRoutePage({ params }: PageProps) {
  const { service } = await params;
  const content = getService(service);

  if (!content) {
    notFound();
  }

  return <ServicePage service={content} />;
}
