"use client";

import { useState } from "react";
import { NumberTicker } from "@/components/motion/number-ticker";
import { RangeSlider } from "@/components/motion/range-slider";
import { Card } from "@/components/page";
import { count, money, perText } from "@/lib/format";
import { monthlyBill, OURS, READY, WHOLESALE } from "@/lib/pricing";

const ROWS = [
  { label: "Registration, each customer", key: "registration", format: money },
  { label: "Phone number", key: "number", format: money },
  { label: "Text sent, per segment", key: "textOut", format: perText },
  { label: "Text received, per segment", key: "textIn", format: perText },
  { label: "1,000 emails", key: "email", format: (each: number) => money(each * 1_000) },
  { label: "Calls, per minute", key: "callMinute", format: perText },
] as const;

function Slider({ label, value, onChange, min, max, step }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number; step: number }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-4 text-ui">
        <span className="font-semibold">{label}</span>
        <span className="tabular-nums">{count(value)}</span>
      </div>
      <RangeSlider aria-label={label} value={value} onValueChange={onChange} min={min} max={max} step={step} formatValueText={count} showTicks={false} className="rounded-control" />
    </div>
  );
}

const Total = ({ value }: { value: number }) => (
  <NumberTicker value={value} decimals={2} format={money} animateOnMount={false} duration={0.35} />
);

export function Calculator() {
  const [customers, setCustomers] = useState(20);
  const [sent, setSent] = useState(1_000);
  const [received, setReceived] = useState(200);
  const [emails, setEmails] = useState(0);
  const [minutes, setMinutes] = useState(0);
  const usage = { customers, sent, received, emails, minutes };
  const ours = monthlyBill(OURS, usage);
  const theirs = monthlyBill(READY, usage);
  const cost = monthlyBill(WHOLESALE, usage);

  return (
    <Card className="grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <div className="space-y-7 p-6 sm:p-8">
        <Slider label="Customers on your platform" value={customers} onChange={setCustomers} min={1} max={200} step={1} />
        <Slider label="Texts each one sends" value={sent} onChange={setSent} min={0} max={10_000} step={100} />
        <Slider label="Replies each one gets" value={received} onChange={setReceived} min={0} max={5_000} step={50} />
        <Slider label="Emails each one sends" value={emails} onChange={setEmails} min={0} max={10_000} step={100} />
        <Slider label="Minutes each one calls" value={minutes} onChange={setMinutes} min={0} max={1_000} step={10} />
        <p className="text-caption text-muted-foreground">For 28 days, with texts of 160 characters or less.</p>
      </div>
      <div className="min-w-0 border-t border-border p-6 sm:p-8 lg:border-s lg:border-t-0">
        <table className="w-full text-ui max-sm:text-caption">
          <caption className="sr-only">Price comparison</caption>
          <thead>
            <tr className="text-muted-foreground [&>th]:pb-3 [&>th]:font-medium">
              <th scope="col" className="text-start">Every 28 days</th>
              <th scope="col" className="text-end">Ready</th>
              <th scope="col" className="ps-3 sm:ps-6 text-end">Countersign</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {ROWS.map(({ label, key, format }) => (
              <tr key={key} className="border-t border-border">
                <th scope="row" className="py-3 pe-4 text-start font-normal">{label}</th>
                <td className="py-3 text-end text-muted-foreground">{format(READY[key])}</td>
                <td className="py-3 ps-3 sm:ps-6 text-end">{format(OURS[key])}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="tabular-nums">
            <tr className="border-t-2 border-foreground">
              <th scope="row" className="pt-4 text-start text-heading">Total</th>
              <td className="pt-4 text-end text-heading text-muted-foreground"><Total value={theirs} /></td>
              <td className="pt-4 ps-3 sm:ps-6 text-end text-heading"><Total value={ours} /></td>
            </tr>
          </tfoot>
        </table>
        <p className="mt-5 text-ui" aria-live="polite">
          {Math.round((1 - ours / theirs) * 100)}% less, {money(theirs - ours)} saved. After wholesale costs of about {money(cost)}, {money(ours - cost)} is left to run the service.
        </p>
      </div>
    </Card>
  );
}
