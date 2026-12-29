import type { Metadata } from "next";
import { MessagePage } from "@/components/dashboard/message-page";

export const metadata: Metadata = { title: "Email" };

export default function EmailPage({ params }: PageProps<"/dashboard/[customer]/emails/[id]">) {
  return <MessagePage channel="email" params={params} />;
}
