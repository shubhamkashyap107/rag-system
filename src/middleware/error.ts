import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { AppError } from "../errors.js";

const send = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ error: { code, message } });

export function notFoundHandler(_req: Request, res: Response) {
  send(res, 404, "not_found", "Route not found");
}

/** Converts errors to `{error: {code, message}}`. Unknown errors are logged and hidden. */
export function createErrorHandler(log: (msg: string, err?: unknown) => void) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) return send(res, err.status, err.code, err.message);

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return send(res, 413, "file_too_large", "File exceeds the 20 MB limit");
      return send(res, 400, "bad_upload", `Upload error: ${err.message}`);
    }

    // body-parser errors carry a `type` and an HTTP status.
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr.type === "entity.parse.failed") return send(res, 400, "invalid_json", "Request body is not valid JSON");
    if (bodyErr.type === "entity.too.large") return send(res, 413, "payload_too_large", "Request body is too large");

    log(`Unhandled error on ${req.method} ${req.originalUrl}`, err);
    return send(res, 500, "internal_error", "Something went wrong");
  };
}
