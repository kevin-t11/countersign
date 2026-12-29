"use server";

import { refresh } from "next/cache";
import { unsubscribe } from "@/server/messages";
import { getDb } from "@/server/runtime";

/** Open to anyone holding the link. All it can do is stop email. */
export async function unsubscribeAction(messageId: string): Promise<void> {
  unsubscribe(getDb(), { messageId }, "Used the unsubscribe link in an email");
  refresh();
}
