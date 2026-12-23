import { splitSetupBlocks } from "@codex-trajectory/session-preview/source";
import {
  contextTags,
  inputKinds,
  outputKinds,
  dynamicKinds,
} from "../../lib/dialogue-types.ts";
import { isRecord } from "../../lib/json-fields.ts";
import { pretty } from "../../lib/history.ts";
import MarkdownContent from "../MarkdownContent.tsx";
import { fieldValue } from "./ProtocolFields.tsx";
const media = new Map(
  Object.entries({ ...inputKinds, ...outputKinds, ...dynamicKinds }),
);
function UserText({ value }: { value: string }) {
  const { blocks, rest } = splitSetupBlocks(value);
  if (!blocks.length) return <MarkdownContent>{value}</MarkdownContent>;
  return (
    <>
      {blocks.map(({ tag, body }, index) => (
        <div key={index}>
          <strong>
            {contextTags.has(tag) ? "环境与世界状态" : "指令与上下文"} · {tag}
          </strong>
          <pre>{body}</pre>
        </div>
      ))}
      {rest && (
        <>
          <strong>用户正文</strong>
          <MarkdownContent>{rest}</MarkdownContent>
        </>
      )}
    </>
  );
}
function Part({ part, user }: { part: unknown; user: boolean }) {
  if (!isRecord(part) || typeof part.type !== "string")
    return <pre>{pretty(part)}</pre>;
  const { type, text } = part;
  if (
    typeof text === "string" &&
    ["text", "input_text", "inputText"].includes(type)
  ) {
    if (user) return <UserText value={text} />;
    return <MarkdownContent>{text}</MarkdownContent>;
  }
  if (!media.has(type))
    return (
      <>
        <strong>{type}</strong>
        <pre>{pretty(part)}</pre>
      </>
    );
  return (
    <div>
      <strong>{media.get(type)}</strong>
      {Object.entries(part)
        .filter(([key]) => key !== "type")
        .map(([key, value]) => (
          <pre key={key}>
            {key} · {fieldValue(value)}
          </pre>
        ))}
    </div>
  );
}
export function Content({
  value,
  user = false,
}: {
  value: unknown;
  user?: boolean;
}) {
  if (value == null || (Array.isArray(value) && !value.length))
    return <pre>{fieldValue(value)}</pre>;
  if (!Array.isArray(value)) return <pre>{pretty(value)}</pre>;
  return (
    <>
      {value.map((part, index) => (
        <Part key={index} part={part} user={user} />
      ))}
    </>
  );
}
