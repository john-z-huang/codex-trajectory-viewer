import React from "react";
import type { Components } from "react-markdown";

export const markdownComponents: Components = {
  a: ({ href, children }) => href
    ? React.createElement("a", { href }, children)
    : React.createElement("span", null, children),
  img: ({ alt }) => React.createElement("span", { className: "markdown-image-placeholder" }, `[图片：${alt || "无替代文本"}]`),
};
