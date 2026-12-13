/**
 * The demo's settings from the environment, with defaults for the local
 * environment (docs/teknik/demotjanst.md, the table of settings).
 */
export interface Config {
  petvoldApiUrl: string;
  backofficeUrl: string;
  port: number;
  /** The address Petvold sends webhooks to, without the path. */
  publicUrl: string;
  basePath: string;
  /** A Postgres URL, or 'memory'. */
  databaseUrl: string;
  integrationToken: string;
  /** Reads policies, claims, parties and money for the pages (DEMO_READ_TOKEN). */
  readToken: string;
  /** The fake adapter's secret, as Petvold has it (DEMO_BANK_SECRET). */
  bankSecret: string;
  /** Each customer's balance in the fake bank at the start, in minor units (DEMO_START_BALANCE). */
  startBalance: number;
  /** Starts Petvold's runs from the bank's page (DEMO_OPERATIONS_TOKEN). */
  operationsToken: string;
  /** The mailbox as the insurer's document system, role document-service with offers:read (DEMO_DOCUMENTS_TOKEN). */
  documentsToken: string;
  /** How long a check waits for an object's next event before it fails (DEMO_CHECK_WAIT_SECONDS). */
  checkWaitMs: number;
}

export function configFromEnv(env: Record<string, string | undefined>): Config {
  const port = Number(env.DEMO_PORT ?? 8790);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DEMO_PORT must be a port number');
  const basePath = env.DEMO_BASE_PATH?.trim() || '/';
  if (!basePath.startsWith('/')) throw new Error('DEMO_BASE_PATH must start with /');
  const start = Number(env.DEMO_START_BALANCE ?? 1_000_000);
  if (!Number.isInteger(start) || start < 0) throw new Error('DEMO_START_BALANCE must be a whole number of minor units');
  const wait = Number(env.DEMO_CHECK_WAIT_SECONDS ?? 120);
  if (!Number.isInteger(wait) || wait < 0) throw new Error('DEMO_CHECK_WAIT_SECONDS must be a whole number of seconds');
  return {
    petvoldApiUrl: env.PETVOLD_API_URL?.trim() || 'http://localhost:8787',
    backofficeUrl: env.PETVOLD_BACKOFFICE_URL?.trim() || 'http://localhost:5180',
    port,
    publicUrl: (env.DEMO_PUBLIC_URL?.trim() || `http://localhost:${port}`).replace(/\/$/, ''),
    basePath,
    databaseUrl: env.DEMO_DATABASE_URL?.trim() || 'postgres://petvold:petvold@127.0.0.1:5432/petvold_demo?sslmode=disable',
    integrationToken: env.DEMO_INTEGRATION_TOKEN?.trim() || 'dev-integration',
    readToken: env.DEMO_READ_TOKEN?.trim() || 'dev-all',
    // The dev server's own secret for the fake bank (modules/api/src/dev-server.ts); the demo on a server sets it from .env.
    bankSecret: env.DEMO_BANK_SECRET?.trim() || `whsec_${Buffer.alloc(32, 'petvold-dev-fake-bank').toString('base64')}`,
    startBalance: start,
    operationsToken: env.DEMO_OPERATIONS_TOKEN?.trim() || 'dev-operations',
    documentsToken: env.DEMO_DOCUMENTS_TOKEN?.trim() || 'dev-documents',
    checkWaitMs: wait * 1000,
  };
}
