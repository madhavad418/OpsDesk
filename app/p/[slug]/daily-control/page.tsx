import { redirect } from "next/navigation";

/** Daily Control is now a tab inside Analytics. Kept as a redirect so existing
 *  bookmarks and links do not 404. */
export default async function DailyControlRedirect({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/p/${slug}/analytics`);
}
