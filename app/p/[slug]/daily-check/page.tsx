import { DailyDesk } from "@/components/daily-desk";

export default async function DailyPage({ params }: { params: Promise<{ slug: string }> }) {
  return <DailyDesk slug={(await params).slug} />;
}
