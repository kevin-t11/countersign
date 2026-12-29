import { io } from "next/cache";
import { notFound } from "next/navigation";
import { cache } from "react";
import { zoneOf } from "@/lib/format";
import { one } from "./db.ts";
import { getDb } from "./runtime.ts";
import type { Customer } from "./types.ts";

/** The database and the customer in the URL, looked up once per request. */
export const loadCustomer = cache(async (id: string) => {
  await io();
  const db = getDb();
  const customer = one<Customer>(db, "select * from customers where id = ?", id);
  if (!customer) notFound();
  return { db, customer, zone: customer.from_number ? zoneOf(customer.from_number) : "America/New_York" };
});
