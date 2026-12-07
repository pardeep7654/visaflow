/**
 * Starts the test S3 stand-in for E2E. The production build uses the REAL S3
 * driver (STORAGE_DRIVER=s3) pointed at this server via S3_ENDPOINT, so E2E
 * exercises the production storage code path.
 */
import { startMockS3 } from "../support/mock-s3";

const port = Number(process.env.E2E_S3_PORT ?? 3198);
void startMockS3(port).then(() => console.log(`mock S3 listening on ${port}`));
