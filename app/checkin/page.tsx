import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getDriverSession } from "@/lib/driver-auth";
import { CheckinCard } from "./shell";
import { LoginForm } from "./forms";

export const metadata: Metadata = { title: "Driver attendance" };

export default async function CheckinLogin() {
  const session = await getDriverSession();
  if (session) redirect(session.mustReset ? "/checkin/reset" : "/checkin/home");
  return (
    <CheckinCard title="Driver attendance" subtitle="Sign in with your LDAP and PIN">
      <LoginForm />
    </CheckinCard>
  );
}
