import { io } from "next/cache";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { listCustomers } from "@/server/queries";
import { getDb } from "@/server/runtime";

async function ToFirstCustomer(): Promise<never> {
  await io();
  const [first] = listCustomers(getDb());
  redirect(first ? `/dashboard/${first.id}/texts` : "/dashboard/new");
}

export default function DashboardPage() {
  return <Suspense fallback={null}><ToFirstCustomer /></Suspense>;
}
