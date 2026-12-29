import type { Response } from "express";

/** Answer with an HTTP status and a JSON-RPC error body (no request id: none was processed). */
export function rpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}
