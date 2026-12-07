import { DOCX_MIME, type DocumentMime } from "@/lib/applications/constants";
import { sniffRasterImage } from "@/lib/security/image";

/** How many leading bytes `sniffDocument` needs. */
export const SNIFF_BYTES = 8 * 1024;

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  return sig.every((b, i) => bytes[offset + i] === b);
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  const n = Array.from(needle, (c) => c.charCodeAt(0));
  outer: for (let i = 0; i + n.length <= bytes.length; i++) {
    for (let j = 0; j < n.length; j++) if (bytes[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * Detects a document's real type from its first bytes (magic numbers). The
 * browser-declared MIME type and the file extension are never trusted.
 * Returns null for anything that is not an accepted type (HTML, SVG, scripts,
 * executables, other archives…).
 */
export function sniffDocument(bytes: Uint8Array): DocumentMime | null {
  // %PDF-
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  const image = sniffRasterImage(bytes);
  if (image) return image;
  // DOCX = ZIP (PK\x03\x04) whose first entries are the OOXML package parts.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && containsAscii(bytes, "[Content_Types].xml") &&
      (containsAscii(bytes, "word/") || containsAscii(bytes, "_rels/"))) {
    return DOCX_MIME;
  }
  return null;
}

/** File extension (lower-case, without dot) or "". */
export function fileExtension(fileName: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(fileName.trim());
  return m ? m[1]!.toLowerCase() : "";
}

/**
 * Makes a user-supplied file name safe to store and to send back in a
 * Content-Disposition header: no paths, control characters or quotes.
 */
export function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>:|?*]/g, "").replace(/\s+/g, " ").trim();
  const limited = cleaned.length > 120 ? cleaned.slice(cleaned.length - 120) : cleaned;
  return limited || "document";
}
