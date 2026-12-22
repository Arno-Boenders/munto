// Messages from the server that reach the screen (errors, the AI's prompts, notifications) in the language
// chosen under Settings. Read from the config each time, so a new choice counts from the next request; an
// install that never chose, or a config Munto can't read, stays in English.
import { readFileSync } from 'node:fs';
import { configPath } from './paths.js';
import { languageOf, potName, translate } from '../lib/i18n.js';

export function serverLanguage() {
  if (process.env.NODE_TEST_CONTEXT && !process.env.CONFIG_PATH) return languageOf(null); // a test without a config of its own
  try { return languageOf(JSON.parse(readFileSync(configPath(), 'utf8'))); } catch { return languageOf(null); }
}

// tr('{pot} is switched off', { pot }) → "Boodschappen staat uit": t() for src/ (see lib/i18n.js).
export const tr = (text, values) => translate(serverLanguage(), text, values);
// A pot's name as the pages show it, for a message.
export const trPot = (name) => potName(name, serverLanguage());
