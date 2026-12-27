import Link from "next/link";
import { Result } from "@/components/result";
import { formatPhone, shortTime } from "@/lib/format";
import { KIND_LABEL, resultOf } from "@/lib/words";
import type { MessageRow } from "@/server/queries";
import { Row, Table } from "./table";

export function TextsTable({ customerId, texts, zone }: { customerId: string; texts: MessageRow[]; zone: string }) {
  return (
    <Table label="Texts" columns={["To", "Text", "Result", "Asked to send"]}>
      {texts.map((text) => (
        <Row key={text.id}>
          <td>
            <Link href={`/dashboard/${customerId}/texts/${text.id}`} className="font-semibold tabular-nums after:absolute after:inset-0">
              {formatPhone(text.to_number)}
            </Link>
            <span className="block text-caption text-muted-foreground">{KIND_LABEL[text.kind]}</span>
          </td>
          <td className="text-muted-foreground md:w-full md:max-w-0"><p className="line-clamp-2 md:line-clamp-1">{text.sent_body}</p></td>
          <td className="md:whitespace-nowrap"><Result {...resultOf(text)} /></td>
          <td className="text-muted-foreground tabular-nums">{shortTime(text.created_at, zone)}</td>
        </Row>
      ))}
    </Table>
  );
}
