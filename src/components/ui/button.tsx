import Link from "next/link";
import type { ComponentProps } from "react";
import { Button as MotionButton, type ButtonProps } from "@/components/motion/button/base";
import { cn } from "@/lib/utils";

type Look = "primary" | "secondary";

const LOOK: Record<Look, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
  secondary: "border border-transparent bg-card text-foreground shadow-raised hover:border-transparent hover:bg-muted",
};

const SHAPE = "inline-flex h-auto min-h-10 items-center justify-center gap-2 rounded-control px-4 py-2 text-ui font-semibold whitespace-nowrap";

/** beUI's button in this project's shape. */
export function Button({ look = "secondary", className, ...props }: Omit<ButtonProps, "variant" | "size"> & { look?: Look }) {
  return <MotionButton variant={look} pressScale={0.96} className={cn(SHAPE, LOOK[look], className)} {...props} />;
}

/** The same shape for links. Plain CSS, so pages with only links ship no animation code for them. */
export const linkButton = (look: Look = "secondary", className?: string) =>
  cn(SHAPE, "transition-[background-color,scale] duration-150 ease-out active:scale-[0.96]", LOOK[look], className);

export function ButtonLink({ look, className, ...props }: ComponentProps<typeof Link> & { look?: Look; className?: string }) {
  return <Link className={linkButton(look, className)} {...props} />;
}
