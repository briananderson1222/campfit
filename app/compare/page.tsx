import { Suspense } from "react";
import { getCampBySlug } from "@/lib/camp-repository";
import { CompareClient } from "@/components/compare-client";

export const dynamic = "force-dynamic";

export const metadata = {
  robots: { index: false },
  title: "Compare Camps",
  description:
    "Compare up to 3 Denver kids camps side by side — pricing, schedules, age groups, and more.",
};

export default async function ComparePage(
  props: {
    searchParams: Promise<{ camps?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const slugList = [...new Set((searchParams.camps || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean))]
    .slice(0, 3);

  const camps = await Promise.all(
    slugList.map((slug) => getCampBySlug(slug))
  );
  const validCamps = camps.filter(camp => camp?.communitySlug === "denver") as NonNullable<(typeof camps)[number]>[];

  return (
    <Suspense>
      <CompareClient initialCamps={validCamps} />
    </Suspense>
  );
}
