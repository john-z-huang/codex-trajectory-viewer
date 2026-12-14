import { McpClientError } from "./errors.js";

export function validateBaseUrl(input: string): URL {
  const match = /^http:\/\/127\.0\.0\.1(?::(\d{1,5}))?\/?$/.exec(input);
  let url: URL;
  try {
    if (
      !match ||
      (match[1] !== undefined &&
        (Number(match[1]) < 1 || Number(match[1]) > 65535))
    )
      throw new Error("invalid loopback URL");
    url = new URL(input);
  } catch {
    throw new McpClientError(
      "invalid_server_url",
      "CTV_MCP_SERVER_URL must be a loopback HTTP URL.",
      "Use http://127.0.0.1:4317 with no path, query, or credentials.",
    );
  }
  if (hasNonLoopbackParts(url)) {
    throw new McpClientError(
      "invalid_server_url",
      "The MCP client only connects to an IPv4 loopback HTTP server.",
      "Set CTV_MCP_SERVER_URL to http://127.0.0.1:PORT with no path, query, or credentials.",
    );
  }
  return url;
}

function hasNonLoopbackParts(url: URL): boolean {
  return (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  );
}
