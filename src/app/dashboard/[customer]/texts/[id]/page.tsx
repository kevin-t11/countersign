import type { Metadata } from "next";
import { MessagePage } from "@/components/dashboard/message-page";

export const metadata: Metadata = { title: "Text" };

export default function TextPage({ params }: PageProps<"/dashboard/[customer]/texts/[id]">) {
  return <MessagePage channel="text" params={params} />;
}
