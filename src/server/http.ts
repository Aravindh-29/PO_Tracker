import { ZodError } from "zod";

export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function endpoint(handler: () => Promise<Response | unknown>) {
  try {
    const result = await handler();
    return result instanceof Response
      ? result
      : Response.json(result, {
          headers: { "Cache-Control": "private, no-store" },
        });
  } catch (error) {
    let status = 500;
    let message = "The request could not be completed.";
    if (error instanceof HttpError) {
      status = error.status;
      message = error.message;
    } else if (error instanceof ZodError) {
      status = 400;
      const issue = error.issues[0];
      message = [issue.path.join("."), issue.message]
        .filter(Boolean)
        .join(": ");
    } else {
      const code = (error as { code?: string } | undefined)?.code;
      if (code === "23505") {
        status = 409;
        message = (error as { constraint?: string }).constraint === "operators_username_key"
          ? "An administrator with this email already exists."
          : "A matching record already exists.";
      } else if (code === "23503") {
        status = 409;
        message = "This assignment conflicts with an existing record.";
      } else if (code === "23514" || code === "22003") {
        status = 400;
        message = "One or more values are outside the permitted range.";
      } else if (code === "55P03" || code === "40001" || code === "40P01") {
        status = 409;
        message = "Another update is in progress. Refresh and retry.";
      } else {
        console.error(
          "Tracker request failed",
          code || (error instanceof Error ? error.name : "Unknown error"),
        );
      }
    }
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (error instanceof HttpError && error.retryAfterSeconds !== undefined)
      headers.set("Retry-After", String(error.retryAfterSeconds));
    return Response.json({ error: message }, { status, headers });
  }
}

export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const expected = new URL(process.env.APP_URL || request.url).origin;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (
    fetchSite === "cross-site" || (fetchSite === "same-site" && !origin) ||
    (origin &&
      origin !== expected &&
      !(
        isLoopback(origin) &&
        isLoopback(expected) &&
        new URL(origin).protocol === new URL(expected).protocol &&
        new URL(origin).port === new URL(expected).port
      ))
  ) {
    throw new HttpError(403, "This request must originate from the tracker.");
  }
}

export function isLoopback(url: string) {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function sessionTransport(host: string | null, appUrl: string | undefined) {
  try {
    const configured = appUrl ? new URL(appUrl) : null;
    if (configured?.protocol === "https:") return "secure";
    if (configured && (configured.protocol !== "http:" || !isLoopback(configured.href))) return null;
    if (host && /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i.test(host)) return "loopback";
  } catch {
    // A malformed public origin must never enable a plaintext session.
  }
  return null;
}

export async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit)
    throw new HttpError(413, "File or request exceeds the size limit.");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "A request body is required.");
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, "File or request exceeds the size limit.");
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function jsonBody(request: Request, limit = 32 * 1024) {
  checkOrigin(request);
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    throw new HttpError(415, "Send JSON data.");
  const body = await boundedBody(request, limit);
  try {
    return JSON.parse(body.toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}
