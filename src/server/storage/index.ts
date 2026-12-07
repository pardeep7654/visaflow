import "server-only";
import os from "node:os";
import path from "node:path";
import { env } from "@/lib/env";
import { createLocalDriver } from "./local-driver";
import { createS3Driver } from "./s3-driver";
import type { StorageDriver } from "./types";

let driver: StorageDriver | undefined;
let override: StorageDriver | undefined;

export function localStorageRoot(): string {
  return env().STORAGE_LOCAL_DIR || path.join(os.tmpdir(), "visaflow-storage");
}

/** The configured storage driver (STORAGE_DRIVER). */
export function storage(): StorageDriver {
  if (override) return override;
  if (driver) return driver;
  const e = env();
  driver =
    e.STORAGE_DRIVER === "s3"
      ? createS3Driver({
          bucket: e.S3_BUCKET,
          region: e.S3_REGION,
          endpoint: e.S3_ENDPOINT || undefined,
          accessKeyId: e.S3_ACCESS_KEY_ID,
          secretAccessKey: e.S3_SECRET_ACCESS_KEY,
          forcePathStyle: e.S3_FORCE_PATH_STYLE === "true",
        })
      : createLocalDriver({ rootDir: localStorageRoot(), secret: e.AUTH_SECRET });
  return driver;
}

/** Tests only: swap the driver (e.g. to simulate a storage outage). */
export function setStorageDriverForTests(next: StorageDriver | undefined) {
  if (process.env.NODE_ENV !== "test") throw new Error("setStorageDriverForTests is only available in tests");
  override = next;
}

export { documentStorageKey, type StorageDriver } from "./types";
