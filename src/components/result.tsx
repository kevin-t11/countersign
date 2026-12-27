import type { Tone } from "@/lib/words";
import { CheckIcon, ClockIcon, CrossIcon } from "./ui/icons";

const TONE = {
  good: { Icon: CheckIcon, color: "text-success" },
  bad: { Icon: CrossIcon, color: "text-destructive" },
  wait: { Icon: ClockIcon, color: "text-warning" },
} as const;

/** What happened, as an icon and words. Never color alone. */
export function Result({ tone, label }: { tone: Tone; label: string }) {
  const { Icon, color } = TONE[tone];
  return (
    <span className={`inline-flex items-start gap-1.5 align-top font-medium ${color}`}>
      <Icon className="mt-[0.15em] size-[1.15em]" />
      {label}
    </span>
  );
}
