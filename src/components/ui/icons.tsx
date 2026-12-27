import { ArrowLeft, Check, Clock, Download, type LucideIcon, Plus, Search, X } from "lucide-react";

/** Lucide at one weight. Decorative, so the words beside an icon carry the meaning. */
function icon(Shape: LucideIcon) {
  return function Icon({ className = "size-[1.15em]" }: { className?: string }) {
    return <Shape aria-hidden="true" strokeWidth={2.25} className={`shrink-0 ${className}`} />;
  };
}

export const ArrowLeftIcon = icon(ArrowLeft);
export const CheckIcon = icon(Check);
export const ClockIcon = icon(Clock);
export const CrossIcon = icon(X);
export const DownloadIcon = icon(Download);
export const PlusIcon = icon(Plus);
export const SearchIcon = icon(Search);
