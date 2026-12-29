"use client";

import { useActionState } from "react";
import {
  addCustomerAction, buyNumberAction, checkDomainAction, emailSetupAction, findNumbersAction, ownNumberAction, registerAction, teamPhoneAction, testModeAction,
  type FormState,
} from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { formatPhone, money } from "@/lib/format";
import { VERTICALS, type NumberOffer } from "@/server/providers/types";
import { ActionForm } from "./form";

const Message = ({ state }: { state: FormState }) => (
  <p role="status" className={`text-ui font-medium empty:hidden ${state?.ok ? "text-success" : "text-destructive"}`}>{state?.message}</p>
);

export function CustomerForm() {
  return (
    <ActionForm action={addCustomerAction} submit="Add customer" pending="Adding…">
      {(values) => <TextField label="Business name" name="name" placeholder="Bella Salon" autoComplete="off" defaultValue={values.name} hint="The business whose customers will get the texts." />}
    </ActionForm>
  );
}

function Offer({ customerId, offer }: { customerId: string; offer: NumberOffer }) {
  const [state, buy, isPending] = useActionState(buyNumberAction.bind(null, customerId), null);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div>
        <p className="font-semibold tabular-nums">{formatPhone(offer.phone)}</p>
        <p className="text-caption text-muted-foreground">
          {[offer.place, `${money(offer.monthly)} a month`, offer.upfront > 0 ? `${money(offer.upfront)} to start` : null].filter(Boolean).join(", ")}
        </p>
      </div>
      <form action={buy} className="flex items-center gap-3">
        <input type="hidden" name="phone" value={offer.phone} />
        <Message state={state} />
        {state?.ok ? null : <Button type="submit" disabled={isPending}>{isPending ? "Ordering…" : "Buy number"}</Button>}
      </form>
    </li>
  );
}

export function NumberSearch({ customerId }: { customerId: string }) {
  const [state, find, isPending] = useActionState(findNumbersAction, null);
  return (
    <div className="space-y-4">
      <form action={find} className="flex flex-wrap items-end gap-3">
        <TextField label="Area code" name="areaCode" inputMode="numeric" autoComplete="off" placeholder="512" defaultValue={state?.values?.areaCode} className="w-32" />
        <Button type="submit" look="primary" disabled={isPending} className="min-h-11">{isPending ? "Looking…" : "Find numbers"}</Button>
      </form>
      <Message state={state} />
      {state?.offers ? (
        <ul className="divide-y divide-border border-y border-border">
          {state.offers.map((offer) => <Offer key={offer.phone} customerId={customerId} offer={offer} />)}
        </ul>
      ) : null}
    </div>
  );
}

export function OwnNumberForm({ customerId }: { customerId: string }) {
  return (
    <Panel look="secondary" trigger="Use a number I have" title="Use a number you have" description="For a number that is already in your carrier account.">
      <ActionForm action={ownNumberAction.bind(null, customerId)} submit="Add number" pending="Checking…">
        {(values) => <TextField label="Phone number" name="phone" type="tel" autoComplete="off" placeholder="(512) 555-0142" defaultValue={values.phone} />}
      </ActionForm>
    </Panel>
  );
}

export function TestModeButton({ customerId, phone, isOn }: { customerId: string; phone: string; isOn: boolean }) {
  const [state, run, isPending] = useActionState(testModeAction.bind(null, customerId, phone, !isOn), null);
  return (
    <form action={run} className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={isPending}>{isOn ? "Turn off test mode" : "Turn on test mode"}</Button>
      <Message state={state?.ok ? null : state} />
    </form>
  );
}

const VERTICAL_OPTIONS = Object.entries(VERTICALS).map(([value, label]) => ({ value, label }));

export function RegisterForm({ customerId, name, isLive, isRetry, saved }: {
  customerId: string; name: string; isLive: boolean; isRetry: boolean; saved: Record<string, string>;
}) {
  return (
    <Panel
      trigger={isRetry ? "Fix and file again" : "Register this business"} title="Register with the carriers"
      description="AT&T, T-Mobile and Verizon check every business that texts from software. Use the details from the IRS letter, word for word."
    >
      <ActionForm action={registerAction.bind(null, customerId)} submit="File registration" pending="Filing…">
        {(typed) => {
          const values: Record<string, string> = { brandName: name, ...saved, ...typed };
          return (
            <>
              <TextField label="Legal business name" name="legalName" placeholder="Bella Salon LLC" defaultValue={values.legalName} hint="Exactly as on the IRS letter. A mismatch is the most common refusal." />
              <TextField label="Name customers know" name="brandName" defaultValue={values.brandName} />
              <TextField label="Tax ID (EIN)" name="ein" inputMode="numeric" autoComplete="off" placeholder="12-3456789" defaultValue={values.ein} />
              <SelectField label="Kind of business" name="vertical" options={VERTICAL_OPTIONS} defaultValue={values.vertical ?? "PROFESSIONAL"} />
              <TextField label="Street address" name="street" autoComplete="street-address" defaultValue={values.street} />
              <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_6rem] gap-3">
                <TextField label="City" name="city" autoComplete="address-level2" defaultValue={values.city} />
                <TextField label="State" name="state" autoComplete="address-level1" maxLength={2} placeholder="TX" defaultValue={values.state} />
                <TextField label="ZIP" name="zip" inputMode="numeric" autoComplete="postal-code" maxLength={5} defaultValue={values.zip} />
              </div>
              <TextField label="Business phone" name="phone" type="tel" autoComplete="tel" placeholder="(512) 555-0142" defaultValue={values.phone} />
              <TextField label="Contact email" name="email" type="email" autoComplete="email" defaultValue={values.email} />
              <TextField label="Website" name="website" type="url" placeholder="https://bellasalon.com" defaultValue={values.website} hint="Carriers open it. It should show the business and the form where people agree." />
              <TextArea label="Example text 1" name="sample1" rows={2} defaultValue={values.sample1 ?? `${name}: your appointment is tomorrow at 3 PM. Reply STOP to opt out.`} />
              <TextArea label="Example text 2" name="sample2" rows={2} defaultValue={values.sample2 ?? `${name}: 20% off through Sunday. Reply STOP to opt out.`} />
              <label className="flex items-start gap-3 text-ui">
                <input type="checkbox" name="agree" value="yes" className="mt-0.5 size-5 shrink-0 accent-primary" />
                <span>
                  {isLive
                    ? "These details are true, I accept the carrier’s terms, and I understand this costs money: about $4.50 for the business, plus review and monthly fees for its texting plan."
                    : "These details are true. In the demo nothing is filed and nothing is charged."}
                </span>
              </label>
            </>
          );
        }}
      </ActionForm>
    </Panel>
  );
}

export function EmailSetupForm({ customerId, saved }: { customerId: string; saved: Record<string, string> | null }) {
  return (
    <Panel
      look={saved ? "secondary" : "primary"} trigger={saved ? "Change" : "Set up email"} title="Set up email"
      description="Emails come from an address at the business’s own website, so people recognize them and mail apps trust them."
    >
      <ActionForm action={emailSetupAction.bind(null, customerId)} submit="Save" pending="Saving…">
        {(typed) => {
          const values = { ...saved, ...typed } as Record<string, string | undefined>;
          return (
            <>
              <TextField label="Send from" name="sender" type="email" autoComplete="off" placeholder="hello@bellasalon.com" defaultValue={values.sender} hint="It doesn’t need an inbox. Gmail and other free addresses don’t work here." />
              <TextField label="Replies go to" name="replyTo" type="email" autoComplete="email" placeholder="maya@bellasalon.com" defaultValue={values.replyTo} hint="An inbox someone reads." />
              <TextField label="Business address" name="postalAddress" autoComplete="street-address" placeholder="100 Congress Ave, Austin, TX 78701" defaultValue={values.postalAddress} hint="US law asks for it in marketing emails. It’s added at the end of each one." />
            </>
          );
        }}
      </ActionForm>
    </Panel>
  );
}

export function CheckDomainButton({ customerId }: { customerId: string }) {
  const [state, check, isPending] = useActionState(checkDomainAction.bind(null, customerId), null);
  return (
    <form action={check} className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={isPending}>{isPending ? "Checking…" : "Check again"}</Button>
      <Message state={state} />
    </form>
  );
}

export function TeamPhoneForm({ customerId, phone }: { customerId: string; phone: string | null }) {
  const [state, save, isPending] = useActionState(teamPhoneAction.bind(null, customerId), null);
  return (
    <div className="space-y-3">
      <form action={save} className="flex flex-wrap items-end gap-3">
        <TextField
          key={phone} label="Your team’s phone" name="phone" type="tel" autoComplete="tel" placeholder="(512) 555-0142" className="w-52"
          defaultValue={state?.values?.phone ?? (phone ? formatPhone(phone) : undefined)}
        />
        <Button type="submit" look={phone ? "secondary" : "primary"} disabled={isPending} className="min-h-11">{isPending ? "Saving…" : "Save"}</Button>
      </form>
      <Message state={state} />
    </div>
  );
}
