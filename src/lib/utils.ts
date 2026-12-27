import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Teaches the merge about this project's own sizes. Without it, "text-ui" looks like a color and removes the real one. */
const merge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display", "title", "heading", "body", "ui", "caption"],
      radius: ["control", "panel"],
      shadow: ["raised"],
    },
  },
});

export const cn = (...classes: ClassValue[]) => merge(clsx(classes));
