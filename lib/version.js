// Names the build this server is running, so pages left open from before an update can refresh themselves.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = () => {
  try { return readFileSync(join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim(); } catch { return 'dev'; }
};
// Read once per server start: a new build on disk is not running until the app restarts.
export const version = () => (globalThis.gramVersion ??= read());
