import path from "node:path";
import multer from "multer";
import { unsupported } from "../errors.js";
import { fileExtension, SUPPORTED_EXTENSIONS } from "../ingestion/parsers/index.js";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Single file in memory (field "file"), size-capped, extension allowlisted before buffering. */
export const uploadSingleFile = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8", // keep non-ASCII filenames intact
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    if (SUPPORTED_EXTENSIONS.includes(fileExtension(file.originalname))) cb(null, true);
    else cb(unsupported(`Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(", ")}`));
  },
}).single("file");

/** Strips directories and control characters; keeps names readable for citations. */
export function sanitizeFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/"));
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return clean.slice(-200) || "upload";
}
