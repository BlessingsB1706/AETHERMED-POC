import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SHARED = ['labRules', 'aiExplain'];
const isShared = (f: string) => f.endsWith('.ts') && !f.endsWith('.test.ts');

describe('server copies of shared code', () => {
  for (const d of SHARED) {
    it(`supabase/functions/_shared/${d} matches src/lib/${d} (run npm run sync:shared if this fails)`, () => {
      const src = fileURLToPath(new URL(`../src/lib/${d}/`, import.meta.url));
      const dst = fileURLToPath(new URL(`../../supabase/functions/_shared/${d}/`, import.meta.url));
      const files = readdirSync(src).filter(isShared).sort();
      expect(readdirSync(dst).filter(isShared).sort()).toEqual(files);
      for (const f of files) expect(readFileSync(dst + f, 'utf8'), f).toBe(readFileSync(src + f, 'utf8'));
    });
  }
});
