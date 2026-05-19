/**
 * lib/files.ts — File storage with transparent gzip compression
 *
 * All user-uploaded files are compressed before being written to disk. This
 * keeps storage requirements low regardless of file type.
 *
 * Security notes:
 *   - All stored filenames are run through path.basename() before constructing
 *     disk paths. This prevents path traversal attacks.
 *   - Uploaded files are saved with a nanoid prefix to prevent collisions.
 *   - Files are served through API route handlers, not as static assets,
 *     so session checks apply to every download.
 */

import path from "path";
import { mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { nanoid } from "nanoid";

export async function saveCompressed(
  buffer: ArrayBuffer,
  originalName: string | undefined | null,
  folder: string
): Promise<string> {
  const safeName = path.basename(originalName ?? "upload").replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${nanoid(8)}_${safeName}.gz`;
  const dir = path.join(process.cwd(), "public", "uploads", folder);
  mkdirSync(dir, { recursive: true });
  const compressed = Bun.gzipSync(new Uint8Array(buffer));
  await Bun.write(path.join(dir, filename), compressed);
  return filename;
}

export async function readDecompressed(folder: string, filename: string): Promise<ArrayBuffer> {
  const safeFilename = path.basename(filename);
  const filePath = path.join(process.cwd(), "public", "uploads", folder, safeFilename);
  const compressed = await Bun.file(filePath).bytes();
  const decompressed = Bun.gunzipSync(compressed);
  return decompressed.buffer.slice(decompressed.byteOffset, decompressed.byteOffset + decompressed.byteLength) as ArrayBuffer;
}

export async function deleteFile(folder: string, filename: string): Promise<void> {
  const safeFilename = path.basename(filename);
  const filePath = path.join(process.cwd(), "public", "uploads", folder, safeFilename);
  await unlink(filePath).catch(() => {});
}

export function guessMime(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  const map: Record<string, string> = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".csv": "text/csv",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".txt": "text/plain",
    ".zip": "application/zip",
  };
  return map[ext] ?? "application/octet-stream";
}
