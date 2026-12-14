// Runs once when the Next.js server starts (npm run ui, npm start, the desktop app), not while building.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  // Amounts in other currencies left uncounted by an older Munto, or waiting for a newer rate (src/rates.js).
  // The download, when one is needed, runs in the background: the start never waits on the network.
  // A database that can't be opened shows on the page itself, as it always did.
  try {
    const { startRates } = await import('./src/rates.js');
    startRates();
  } catch (err) {
    console.warn(`Exchange rates: ${err.message}`);
  }
}
