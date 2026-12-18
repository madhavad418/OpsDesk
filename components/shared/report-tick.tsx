"use client";

import { useEffect } from "react";

/** Fires the scheduled-report tick once when a project is opened (see
 *  app/api/projects/[slug]/report-schedules/tick). Renders nothing; errors are
 *  ignored — the daily cron is the safety net and Analytics shows each
 *  schedule's last run. */
export function ReportTick({ slug }: { slug: string }) {
  useEffect(() => {
    fetch(`/api/projects/${slug}/report-schedules/tick`, { method: "POST" }).catch(() => {});
  }, [slug]);
  return null;
}
