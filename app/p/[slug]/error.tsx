"use client"; // Error boundaries must be Client Components

import { RouteError } from "@/components/shared/route-error";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
