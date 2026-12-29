import type { Metadata } from "next";
import { EmailForm } from "@/components/dashboard/forms";
import { MessagesPage } from "@/components/dashboard/messages-page";
import { getConfig } from "@/server/config";

export const metadata: Metadata = { title: "Emails" };

export default function EmailsPage(props: PageProps<"/dashboard/[customer]/emails">) {
  return (
    <MessagesPage
      {...props} channel="email" empty="An email goes out as soon as you send it, if the person agreed to email."
      action={(customerId) => <EmailForm customerId={customerId} isLive={getConfig() !== null} />}
    />
  );
}
