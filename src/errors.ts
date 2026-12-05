/** An error that is safe to show to API clients. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string) => new AppError(400, "bad_request", message);
export const unauthorized = (message = "Missing or invalid credentials") =>
  new AppError(401, "unauthorized", message);
export const notFound = (message = "Not found") => new AppError(404, "not_found", message);
export const conflict = (message: string) => new AppError(409, "conflict", message);
export const unsupported = (message: string) => new AppError(415, "unsupported_media_type", message);
export const upstreamUnavailable = (message: string) => new AppError(502, "upstream_unavailable", message);
