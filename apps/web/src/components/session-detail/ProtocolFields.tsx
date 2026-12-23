import { Fragment } from "react";
import { pretty } from "../../lib/history.ts";
export const absent = "当前会话没有该内容";
export function fieldValue(value: unknown) {
  if (value === undefined) return "未知";
  if (value === null || value === "" || (Array.isArray(value) && !value.length))
    return absent;
  return typeof value === "object" ? pretty(value) : String(value);
}
export function ProtocolFields({
  data,
  labels,
}: {
  data: object;
  labels: Record<string, string>;
}) {
  const values: Record<string, unknown> = Object.fromEntries(
    Object.entries(data),
  );
  return (
    <dl className="protocol-fields">
      {Object.entries(labels).map(([key, name]) => (
        <Fragment key={key}>
          <dt>{name}</dt>
          <dd>{fieldValue(values[key])}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
