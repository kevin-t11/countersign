"use client";

import { CopyButton as MotionCopyButton } from "@/components/motion/copy-button";
import { linkButton } from "./button";

export function CopyButton({ text, label }: { text: string; label: string }) {
  return <MotionCopyButton value={text} showLabel labels={{ copy: label }} className={linkButton("secondary", "gap-0 ps-3 pe-2.5")} />;
}
