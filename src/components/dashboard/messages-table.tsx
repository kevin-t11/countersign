import Link from "next/link";
import { Result } from "@/components/result";
import { formatContact, shortTime } from "@/lib/format";
import { CHANNEL, KIND_LABEL, resultOf } from "@/lib/words";
import type { MessageRow } from "@/server/queries";
import type { Channel } from "@/server/types";
import { Row, Table } from "./table";

export function MessagesTable({ customerId, channel, messages, zone }: { customerId: string; channel: Channel; messages: MessageRow[]; zone: string }) {
  const { page, title } = CHANNEL[channel];
  return (
    <Table label={title} columns={["To", channel === "email" ? "Subject" : "Text", "Result", "Asked to send"]}>
      {messages.map((message) => (
        <Row key={message.id}>
          <td>
            <Link href={`/dashboard/${customerId}/${page}/${message.id}`} className="font-semibold break-all tabular-nums after:absolute after:inset-0">
              {formatContact(message.recipient)}
            </Link>
            <span className="block text-caption text-muted-foreground">{KIND_LABEL[message.kind]}</span>
          </td>
          <td className="text-muted-foreground md:w-full md:max-w-0"><p className="line-clamp-2 md:line-clamp-1">{message.subject ?? message.sent_body}</p></td>
          <td className="md:whitespace-nowrap"><Result {...resultOf(message)} /></td>
          <td className="text-muted-foreground tabular-nums">{shortTime(message.created_at, zone)}</td>
        </Row>
      ))}
    </Table>
  );
}
