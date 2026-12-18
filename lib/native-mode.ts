// Rollback is explicit and project-scoped. Existing credentials and marks stay intact.
export function nativeMode(slug: string) {
  return !(process.env.LEGACY_DAILY_CHECK_PROJECTS || "")
    .split(",")
    .map((s) => s.trim())
    .includes(slug);
}
