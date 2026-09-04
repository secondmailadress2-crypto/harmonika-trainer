import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Layout } from '../src/core/layout';

const hier = dirname(fileURLToPath(import.meta.url));

export function ladeLayout(): Layout {
  return Layout.ausJson(readFileSync(join(hier, '..', 'data', 'layout.json'), 'utf8'));
}
