import { NextResponse } from "next/server";
import { ResearchRunQueueError } from "@/lib/research/run-queue-error";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public message: string,
    public statusCode: number = 500,
    public code?: string,
    /** Extra fields returned beside `error` and `code` (for example the existing record's id on a conflict). */
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function handleApiError(error: unknown) {
  if (error instanceof ApiError) {
    return NextResponse.json(
      { ...error.details, error: error.message, code: error.code },
      { status: error.statusCode }
    );
  }

  if (error instanceof ResearchRunQueueError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.statusCode }
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: "Validation failed", code: "VALIDATION_ERROR", details: error.flatten() },
      { status: 400 }
    );
  }

  // A malformed id in the path or query (Postgres invalid_text_representation, e.g. "abc" for a uuid) is the
  // caller's mistake, not a server fault.
  if (isPostgresError(error, "22P02")) {
    console.warn("Invalid identifier:", (error as Error).message);
    return NextResponse.json({ error: "Invalid identifier", code: "INVALID_ID" }, { status: 400 });
  }

  console.error("Unexpected error:", error);
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}

function isPostgresError(error: unknown, code: string): boolean {
  // postgres.js raises PostgresError; drizzle wraps it with the original as `cause`.
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 3; depth++) {
    if ((current as { code?: unknown }).code === code && "severity" in current) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Refuses a write whose Origin names another origin. Compared with the Host header, as src/proxy.ts does: NextURL
 * rewrites 127.0.0.1 to localhost, so `nextUrl.origin` would refuse the app's own http://127.0.0.1 origin (#123).
 */
export function requireSameOrigin(request: Request & { nextUrl: URL }) {
  const origin = request.headers.get("origin");
  if (origin && origin !== `${request.nextUrl.protocol}//${request.headers.get("host")}`) {
    throw new ApiError("Cross-origin requests are not allowed.", 403, "FORBIDDEN");
  }
}

/** The request body as JSON; a body that isn't JSON is the caller's mistake (400), not a server fault. */
export async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    throw new ApiError("Request body must be JSON", 400, "INVALID_JSON");
  }
}

export function successResponse<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function createdResponse<T>(data: T) {
  return NextResponse.json(data, { status: 201 });
}
