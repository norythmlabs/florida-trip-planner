/*
 * sync-function.mjs: copies the form rules into the server function's folder.
 *
 * Supabase uploads only the function's own folder, but the browser and the server must apply the
 * same rules. A copy, made by "npm run sync-function" and checked by a test, is the simplest bridge.
 */
import { readFileSync, writeFileSync } from 'node:fs';

export const HEADER = '// COPY of js/project-form.js, made by "npm run sync-function". Edit the original.\n';
export const source = () => HEADER + readFileSync(new URL('../js/project-form.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const target = new URL('../supabase/functions/research/shared/project-form.js', import.meta.url);

if (process.argv[1]?.endsWith('sync-function.mjs')) { writeFileSync(target, source()); console.log('Copied.'); }
