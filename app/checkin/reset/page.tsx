import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getDriverSession } from "@/lib/driver-auth";
import { CheckinCard } from "../shell";
import { PinForm } from "../forms";

export const metadata: Metadata = { title: "Set your PIN" };

export default async function CheckinReset() {
  const session = await getDriverSession();
  if (!session) redirect("/checkin");
  return (
    <CheckinCard
      title={session.mustReset ? `Welcome, ${session.name.split(" ")[0]}` : "Change your PIN"}
      subtitle={session.mustReset ? "Choose your own PIN before you continue. You'll use it every time you sign in." : "Choose a new 6-digit PIN."}
    >
      <PinForm first={session.mustReset} />
    </CheckinCard>
  );
}
