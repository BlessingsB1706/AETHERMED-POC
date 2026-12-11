// Copies the shared, framework-free code into the Supabase functions so the server runs the
// exact same rules engine and AI contract as the app. Run after editing either folder:
//   npm run sync:shared
// A test (tests/shared-sync.test.ts) fails if the copies drift.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SHARED = ['labRules', 'aiExplain'];
const src = (d) => fileURLToPath(new URL(`../src/lib/${d}/`, import.meta.url));
const dst = (d) => fileURLToPath(new URL(`../../supabase/functions/_shared/${d}/`, import.meta.url));
export const isShared = (f) => f.endsWith('.ts') && !f.endsWith('.test.ts');

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const d of SHARED) {
    rmSync(dst(d), { recursive: true, force: true });
    mkdirSync(dst(d), { recursive: true });
    for (const f of readdirSync(src(d)).filter(isShared)) copyFileSync(src(d) + f, dst(d) + f);
    console.log(`synced ${d}`);
  }
}
