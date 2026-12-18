import { BlurFade } from "@/components/ui/blur-fade";
import { InfoHint } from "@/components/shared/info-hint";

export function PageHeader({
  title,
  description,
  actions,
  brand,
  info,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** Client/partner branding for the top of a headline page (e.g. the ops
   *  dashboard) — sits above `actions` on the right, always visible. */
  brand?: React.ReactNode;
  /** "How this page works" for new users — the ⓘ beside the title. */
  info?: React.ReactNode;
}) {
  return (
    <BlurFade duration={0.35}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-1.5 text-xl font-bold tracking-tight sm:text-2xl">
            {title}
            {info ? <InfoHint title={title} className="size-5 [&_svg]:size-4">{info}</InfoHint> : null}
          </h1>
          {description ? (
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          {brand}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </div>
    </BlurFade>
  );
}
