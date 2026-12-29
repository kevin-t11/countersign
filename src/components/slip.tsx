import type { Tone } from "@/lib/words";
import { Card } from "./page";
import { Result } from "./result";
import { cn } from "@/lib/utils";
import { CheckIcon } from "./ui/icons";

export type Permission = { wording: string; agreed: string; how: string };

export type SlipProps = {
  heading: string;
  from: string;
  subject?: string;
  body: string;
  result: { tone: Tone; label: string };
  detail: string;
  permission: Permission | null;
  /** Why the right half is empty. */
  empty?: { title: string; detail: string };
};

/** A message and the permission that let it go out, as two halves of one slip. No permission, no second half. */
export function Slip({ heading, from, subject, body, result, detail, permission, empty }: SlipProps) {
  const refused = permission === null;
  return (
    <Card className="@container">
      <div className="grid @2xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5 p-6 @lg:p-8">
          <div className="text-ui">
            <h3 className="font-semibold">{heading}</h3>
            <p className="text-muted-foreground">From {from}</p>
          </div>
          <div className={cn("w-fit max-w-[34ch] rounded-panel rounded-es-sm bg-muted px-4 py-3 wrap-anywhere", refused && "text-muted-foreground line-through decoration-1")}>
            {subject ? <p className="mb-2 font-semibold">{subject}</p> : null}
            <p className="whitespace-pre-line">{body}</p>
          </div>
          <div className="mt-auto space-y-0.5 text-ui" aria-live="polite">
            <Result {...result} />
            <p className="text-muted-foreground">{detail}</p>
          </div>
        </div>

        <div className="min-w-0 border-t border-dashed border-input/60 p-6 @lg:p-8 @2xl:border-t-0 @2xl:border-s">
          {permission ? (
            <div className="flex h-full flex-col gap-5">
              <h3 className="text-ui font-semibold">Permission</h3>
              <blockquote className="text-pretty">“{permission.wording}”</blockquote>
              <div className="mt-auto flex items-start gap-2 border-t border-primary pt-3 text-ui text-primary">
                <CheckIcon className="mt-0.5 size-[1.15em]" />
                <p>
                  <span className="block font-semibold">Agreed {permission.agreed}</span>
                  {permission.how}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col justify-center gap-1 text-ui">
              <h3 className="font-semibold">{empty?.title ?? "No permission on record"}</h3>
              <p className="max-w-[40ch] text-muted-foreground">{empty?.detail}</p>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
