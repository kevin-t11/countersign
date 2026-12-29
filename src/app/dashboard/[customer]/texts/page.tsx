import type { Metadata } from "next";
import { SendForm } from "@/components/dashboard/forms";
import { MessagesPage } from "@/components/dashboard/messages-page";
import { getConfig } from "@/server/config";

export const metadata: Metadata = { title: "Texts" };

export default function TextsPage(props: PageProps<"/dashboard/[customer]/texts">) {
  return (
    <MessagesPage
      {...props} channel="text" empty="Texts sent outside someone’s local texting hours wait until morning."
      action={(customerId) => <SendForm customerId={customerId} isLive={getConfig() !== null} />}
    />
  );
}
