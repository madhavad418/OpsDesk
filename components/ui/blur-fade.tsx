"use client"

import { cn } from "@/lib/utils"

interface BlurFadeProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
  className?: string
  /** Seconds before the entrance starts. */
  delay?: number
  /** Seconds the entrance lasts. */
  duration?: number
}

/**
 * CSS-only blur/fade/slide entrance. Replaces the motion/AnimatePresence
 * version — CSS animations cannot be left stuck in their hidden state by
 * hydration timing, so content is always visible even if JS never runs.
 */
export function BlurFade({
  children,
  className,
  delay = 0,
  duration = 0.4,
  style,
  ...props
}: BlurFadeProps) {
  return (
    <div
      className={cn(
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:fill-mode-backwards",
        className
      )}
      style={{
        animationDelay: `${delay}s`,
        animationDuration: `${duration}s`,
        ...style,
      }}
      {...props}
    >
      {children}
    </div>
  )
}
