import { redirect } from "next/navigation";
import { DEMO_PATH } from "@/components/site/shell";

export default function DashboardPage() {
  redirect(DEMO_PATH);
}
