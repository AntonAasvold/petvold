/** The shared ImportsStore suite against Postgres, as the service role imports_service. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresImportsStore } from '../src/postgres.ts';
import { importsStoreSuite, runOf } from '../test-suites/imports-store.ts';

const ownerUrl = process.env.TEST_DATABASE_URL;
const serviceUrl = process.env.IMPORTS_TEST_DATABASE_URL;
if (!ownerUrl || !serviceUrl) throw new Error('TEST_DATABASE_URL or IMPORTS_TEST_DATABASE_URL is missing. Copy .env.example to .env.');

const admin = new pg.Pool({ connectionString: ownerUrl, max: 1 });
const pool = new pg.Pool({ connectionString: serviceUrl, max: 4 });
after(async () => {
  await pool.end();
  await admin.end();
});
const clean = () => admin.query('truncate imports.mapping, imports.file, imports.run cascade');

importsStoreSuite('PostgresImportsStore', async () => {
  await clean();
  return { store: new PostgresImportsStore(pool) };
});

test('a file and a mapping never change, and nothing is removed', async () => {
  await clean();
  const store = new PostgresImportsStore(pool);
  await store.addRun(runOf(1), [{ part: 'parties', text: '{"part":"parties","rows":0}' }]);
  await assert.rejects(pool.query(`update imports.file set content = 'x'`), /permission denied/);
  await assert.rejects(pool.query(`update imports.run set created_by = 'x'`), /permission denied/);
  await assert.rejects(pool.query(`delete from imports.run`), /permission denied/);
  await assert.rejects(pool.query(`update imports.mapping set id = 'x'`), /permission denied/);
});
