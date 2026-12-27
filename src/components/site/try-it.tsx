"use client";

import { useState } from "react";
import { Slip, type SlipProps } from "@/components/slip";
import { Choice, type Option } from "@/components/ui/field";

const KINDS = [{ value: "reminders", label: "Reminder" }, { value: "marketing", label: "Offer" }] as const;
const CLOCKS = [{ value: "day", label: "2 PM" }, { value: "night", label: "11 PM" }] as const;

export function TryIt({ people, answers }: { people: readonly Option<string>[]; answers: Record<string, SlipProps> }) {
  const [person, setPerson] = useState(people[0].value);
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("reminders");
  const [clock, setClock] = useState<(typeof CLOCKS)[number]["value"]>("day");

  return (
    <div className="space-y-5">
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-[1.4fr_1fr_1fr]">
        <Choice label="Send to" options={people} value={person} onChange={setPerson} />
        <Choice label="What" options={KINDS} value={kind} onChange={setKind} />
        <Choice label="When" options={CLOCKS} value={clock} onChange={setClock} />
      </div>
      <Slip {...answers[`${person}/${kind}/${clock}`]} />
    </div>
  );
}
