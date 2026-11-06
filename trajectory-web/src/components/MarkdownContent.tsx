import ReactMarkdown from "react-markdown";
import { safeMarkdownUrl } from "../lib/markdown-content.ts";
import { markdownComponents } from "../lib/markdown-components.ts";

export interface MarkdownContentProps { children?: string | null }

export default function MarkdownContent({ children }: MarkdownContentProps) {
  return <div className="markdown-body">
    <ReactMarkdown
      urlTransform={safeMarkdownUrl}
      components={markdownComponents}
    >{children}</ReactMarkdown>
  </div>;
}
