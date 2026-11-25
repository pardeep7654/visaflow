import { redirect } from "next/navigation";

/** /{agencySlug} → /{agencySlug}/dashboard (membership is checked by the layout). */
export default async function AgencyIndex({ params }: PageProps<"/[agencySlug]">) {
  const { agencySlug } = await params;
  redirect(`/${agencySlug}/dashboard`);
}
