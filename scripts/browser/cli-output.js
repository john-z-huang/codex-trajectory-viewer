export function parseJsonOutput(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    return parseEmbeddedJson(trimmed);
  }
}

function parseEmbeddedJson(text) {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "{" && text[index] !== "[") continue;

    try {
      return JSON.parse(text.slice(index));
    } catch {
      // CLI 有时会在 JSON 前打印提示；继续查找后续片段。
    }
  }
  return null;
}

function visitObjects(value, visit) {
  if (!value || typeof value !== "object") return;

  visit(value);
  for (const child of Object.values(value)) visitObjects(child, visit);
}

export function assertNoConsoleErrors(output, label) {
  const errors = findReportedConsoleErrors(output);
  if (!errors.length) return;

  throw new Error(
    label +
      " reported browser console/runtime errors: " +
      JSON.stringify(errors).slice(0, 2000),
  );
}

function findReportedConsoleErrors(output) {
  const errors = [];
  const parsed = parseJsonOutput(output);
  if (parsed)
    visitObjects(parsed, (value) => collectStructuredError(value, errors));

  if (hasTextErrorMarker(output))
    errors.push({ output: output.slice(0, 1000) });
  return errors;
}

function collectStructuredError(value, errors) {
  const severity = String(
    value.level ?? value.severity ?? value.type ?? "",
  ).toLowerCase();
  const message = String(
    value.message ?? value.text ?? value.description ?? "",
  ).toLowerCase();
  if (
    severity === "error" ||
    severity === "exception" ||
    /uncaught (exception|error)/.test(message)
  ) {
    errors.push(value);
  }
}

function hasTextErrorMarker(output) {
  const lower = output.toLowerCase();
  const runtimeErrors =
    /net::err_[a-z_]+|uncaught (exception|error)|pageerror|console\.error/;
  const cliErrorCount = /\[error\]|\berrors:\s*[1-9]|\berror\s*>/i;
  return runtimeErrors.test(lower) || cliErrorCount.test(output);
}

export function assertNoCliToolError(output, step) {
  let toolError = /^### Error\b/m.test(output);
  const parsed = parseJsonOutput(output);
  if (parsed) {
    visitObjects(parsed, (value) => {
      if (value.isError === true) toolError = true;
    });
  }
  if (toolError) {
    throw new Error(
      step + " returned a CLI tool error; see its stdout artifact",
    );
  }
}

export function assertNetworkOutput(
  output,
  origin,
  label,
  apiPath = "/api/sessions",
) {
  const requests = findRequests(output);
  rejectFailedRequests(output, label);

  const apiRequests = requests.filter((request) =>
    requestMatchesPath(request, apiPath),
  );
  requireSuccessfulApiRequest(apiRequests, apiPath, label);
  rejectExternalRequests(requests, origin, label);

  return {
    apiRequestCount: apiRequests.length,
    successfulApiRequest: true,
    parsedRequestCount: requests.length,
  };
}

function requestMatchesPath(request, expectedPath) {
  try {
    return new URL(request.url, "http://127.0.0.1").pathname === expectedPath;
  } catch {
    return false;
  }
}

function findRequests(output) {
  const parsed = parseJsonOutput(output);
  const requests = [];
  if (parsed)
    visitObjects(parsed, (value) => collectStructuredRequest(value, requests));

  const text = typeof parsed?.result === "string" ? parsed.result : output;
  collectTextRequests(text, requests);
  return requests;
}

function collectStructuredRequest(value, requests) {
  if (
    typeof value.url === "string" &&
    (value.method || value.status != null || value.resourceType)
  ) {
    requests.push(value);
  }
}

function collectTextRequests(text, requests) {
  const requestPattern = /\[(\w+)\]\s+(https?:\/\/\S+)\s+=>\s+\[(\d{3})\]/g;
  for (const match of text.matchAll(requestPattern)) {
    requests.push({
      method: match[1],
      url: match[2],
      status: Number(match[3]),
    });
  }
}

function rejectFailedRequests(output, label) {
  const failurePattern =
    /net::ERR_[A-Z_]+|"failed"\s*:\s*true|"errorText"\s*:\s*"[^"]+|request failed/i;
  const httpErrorPattern = /(?:=>\s*\[|status(?:Code)?["']?\s*:\s*)[45]\d\d\b/;
  if (failurePattern.test(output) || httpErrorPattern.test(output)) {
    throw new Error(label + " reported a failed browser request");
  }
}

function requireSuccessfulApiRequest(apiRequests, apiPath, label) {
  const found = apiRequests.some(
    (request) => Number(request.status ?? request.statusCode) === 200,
  );
  if (found) return;

  throw new Error(
    label + " network output did not show an HTTP 200 " + apiPath + " request",
  );
}

function rejectExternalRequests(requests, origin, label) {
  const externalRequests = requests.filter((request) => {
    try {
      return (
        /^https?:/.test(request.url) && new URL(request.url).origin !== origin
      );
    } catch {
      return false;
    }
  });
  if (!externalRequests.length) return;

  throw new Error(
    label +
      " requested a non-local origin: " +
      JSON.stringify(externalRequests).slice(0, 1200),
  );
}

export function findPageId(output, expectedUrl) {
  const parsed = parseJsonOutput(output);
  let found = null;
  if (parsed) {
    visitObjects(parsed, (value) => {
      const candidate = matchingPageId(value, expectedUrl);
      if (candidate != null) found = candidate;
    });
  }

  if (found != null) return found;
  const match = output.match(/(?:page\s*id|pageId|id)\s*[:#=]\s*(\d+)/i);
  return match ? Number(match[1]) : null;
}

function matchingPageId(value, expectedUrl) {
  const url = String(value.url ?? value.targetUrl ?? "");
  const candidate = value.pageId ?? value.id ?? value.page;
  if (
    url.includes(expectedUrl) &&
    (typeof candidate === "number" || /^\d+$/.test(String(candidate)))
  ) {
    return Number(candidate);
  }
  return null;
}
