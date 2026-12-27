// Reports the user adds for one company. A POST without `accept` only reads and shows; nothing is stored or used.
import { NextRequest } from "next/server";
import { ApiError, handleApiError, successResponse } from "@/lib/api/errors";
import { securitySymbol } from "@/lib/fundamentals/api";
import { sqlSnapshotStore } from "@/lib/fundamentals/snapshots";
import { deleteDocument, listDocuments, saveDocument, sha256 } from "@/lib/fundamentals/readers/documents";
import { FileError, MAX_FILE_BYTES, readSupplied } from "@/lib/fundamentals/readers/inbox";

type Context = { params: Promise<{ symbol: string }> };
/** Reading a PDF takes a process and a lot of memory, so one upload is read at a time. */
let reading = false;

/** The stored statements are dropped so the next read sees the change. */
const forget = async (sql: Awaited<ReturnType<typeof database>>, symbol: string) => sqlSnapshotStore(sql).drop(symbol);
const database = async () => (await import("@/db/pipeline-sql")).pipelineSql();
const tooLarge = () => new ApiError("The file is larger than 40 MB.", 413, "FILE_TOO_LARGE");

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const documents = (await listDocuments(await database(), symbol, "report"))
      .map(({ id, title, status, reason, currency, period_end, created_at }) => ({ id, title, status, reason, currency, period_end, created_at }));
    return successResponse({ documents });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const symbol = securitySymbol((await params).symbol);
    if (Number(request.headers.get("content-length") || 0) > MAX_FILE_BYTES + 1024 * 1024) throw tooLarge();
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !file.size) throw new ApiError("Choose a file to add.", 400, "NO_FILE");
    if (file.size > MAX_FILE_BYTES) throw tooLarge();
    if (reading) throw new ApiError("Another report is being read. Try again in a minute.", 429, "BUSY");
    reading = true;
    try {
      const bytes = Buffer.from(await file.arrayBuffer()), hash = sha256(bytes);
      const read = await readSupplied(symbol, bytes).catch((error) => {
        if (error instanceof FileError) throw new ApiError(error.message, 422, "UNREADABLE_FILE");
        throw error;
      });
      const title = file.name.replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "Annual report";
      // Accepting names the file that was shown, so a different one can't be slipped in.
      const accept = form!.get("accept");
      if (accept !== null) {
        if (accept !== hash) throw new ApiError("This isn’t the file that was shown. Add it again.", 409, "FILE_CHANGED");
        if (read.status !== "accepted") throw new ApiError(read.reason ?? "The report didn’t pass the checks.", 422, "REJECTED");
        const sql = await database();
        await saveDocument(sql, { symbol, source: "report", document_key: `upload:${hash}`, title, url: null, sha256: hash, ...read });
        await forget(sql, symbol);
      }
      return successResponse({ sha256: hash, title, stored: accept !== null, ...read }, accept === null ? 200 : 201);
    } finally {
      reading = false;
    }
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const id = request.nextUrl.searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError("No such report.", 404, "NOT_FOUND");
    const sql = await database();
    if (!(await deleteDocument(sql, symbol, id))) throw new ApiError("No such report.", 404, "NOT_FOUND");
    await forget(sql, symbol);
    return successResponse({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
