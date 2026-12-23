/*
 * config.js: where the family's votes are kept online, if anywhere.
 *
 * Both values are public by design. The URL just names the database, and the publishable key only
 * lets a visitor ask for what the row-level security rules in supabase/schema.sql allow: nothing,
 * unless they are signed in as the family. The secret key must never be put in this file.
 *
 * Leave both empty to switch syncing off. The site then keeps every vote in the browser, as before.
 */
export const SUPABASE_URL = 'https://kfxccblmpcqofuexccng.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_uZSq6GfslfmFvt_nuEypvA_gyFZX2bG';