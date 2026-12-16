import { saveSiteResult, sitesToRead } from './pgStore';
import { getPublicPage } from './safeFetch';
import { readSite, SiteDeps } from './siteReader';

/** Reads company websites in the background, a few at a time. */

const BATCH = 12;
const AT_ONCE = 4;

const realSite: SiteDeps = { getPage: getPublicPage };

let reading = false;

export async function siteReadTick(deps: SiteDeps = realSite): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    const batch = await sitesToRead(BATCH);
    let index = 0;
    const worker = async () => {
      while (index < batch.length) {
        const company = batch[index++];
        try {
          await saveSiteResult(company.id, await readSite(company.website, deps));
        } catch (err) {
          console.error('companyFinder site read error:', err instanceof Error ? err.message : 'unknown');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, batch.length) }, worker));
  } catch (err) {
    console.error('companyFinder site worker error:', err instanceof Error ? err.message : 'unknown');
  } finally {
    reading = false;
  }
}
