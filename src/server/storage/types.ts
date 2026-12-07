/**
 * Private object storage for client documents.
 *
 * Objects are NEVER public. The app hands out short-lived signed URLs only after
 * checking permissions and record scope. Keys never contain file names or
 * personal data (see `documentStorageKey`).
 */
export type Disposition = "inline" | "attachment";

export interface StorageDriver {
  readonly name: "local" | "s3";
  /** URL (+ headers the browser must send) for a single direct upload. */
  createUploadUrl(key: string, opts: { contentType: string; contentLength: number; expiresInSeconds: number }): Promise<{ url: string; headers: Record<string, string> }>;
  /** Short-lived download/preview URL. */
  createDownloadUrl(key: string, opts: { contentType: string; disposition: Disposition; fileName: string; expiresInSeconds: number }): Promise<string>;
  /** Size of a stored object, or null if it does not exist. */
  stat(key: string): Promise<{ size: number } | null>;
  /** The first `bytes` bytes of an object (for file-type detection). */
  readHead(key: string, bytes: number): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const STORAGE_KEY_PATTERN = new RegExp(`^agencies/${UUID}/students/${UUID}/documents/${UUID}/${UUID}$`);

/** Storage key for one document version. Only opaque ids: no names, no file names. */
export function documentStorageKey(ids: { agencyId: string; studentId: string; documentId: string; versionId: string }): string {
  const key = `agencies/${ids.agencyId}/students/${ids.studentId}/documents/${ids.documentId}/${ids.versionId}`;
  if (!STORAGE_KEY_PATTERN.test(key)) throw new Error("Invalid storage key");
  return key;
}

/** RFC 6266 / 5987 Content-Disposition value with an ASCII fallback. */
export function contentDisposition(disposition: Disposition, fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
