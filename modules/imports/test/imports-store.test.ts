import { InMemoryImportsStore } from '../src/index.ts';
import { importsStoreSuite } from '../test-suites/imports-store.ts';

importsStoreSuite('InMemoryImportsStore', async () => ({ store: new InMemoryImportsStore() }));
