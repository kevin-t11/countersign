import Link from "next/link";
import { Result } from "@/components/result";
import { contactPath, duration, formatPhone, money, shortTime } from "@/lib/format";
import { callResult } from "@/lib/words";
import { callPrice, talked, type Call } from "@/server/calls";
import { Row, Table } from "./table";

export function CallsTable({ customerId, calls, zone }: { customerId: string; calls: Call[]; zone: string }) {
  return (
    <Table label="Calls" columns={["Person", "Result", "Length", "Cost", "Started"]}>
      {calls.map((call) => {
        const length = talked(call);
        const detail = `text-muted-foreground tabular-nums ${length > 0 ? "" : "max-md:hidden!"}`;
        return (
        <Row key={call.id}>
          <td>
            <Link href={`/dashboard/${customerId}/consent/${contactPath(call.recipient)}`} className="font-semibold tabular-nums after:absolute after:inset-0">
              {formatPhone(call.recipient)}
            </Link>
            <span className="block text-caption text-muted-foreground">{call.kind === "marketing" ? "Sales" : "Visit or order"}</span>
          </td>
          <td className="md:w-full"><Result {...callResult(call)} /></td>
          <td className={detail}><span className="md:hidden">Length: </span>{length > 0 ? duration(length) : "–"}</td>
          <td className={detail}><span className="md:hidden">Cost: </span>{length > 0 ? money(callPrice(call) / 1_000_000) : "Free"}</td>
          <td className="text-muted-foreground tabular-nums">{shortTime(call.created_at, zone)}</td>
        </Row>
        );
      })}
    </Table>
  );
}
