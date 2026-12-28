import { BusinessType } from './businessTypes';
import { dropChains } from './chains';
import { CompanyStore, saveFound } from './store';
import { FoundCompany, SearchArea, SourceBusyError, SourceName } from './types';

export type SourceRunStatus = 'waiting' | 'running' | 'done' | 'busy' | 'failed';

export interface SourceRun {
  source: SourceName;
  status: SourceRunStatus;
  found: number;
  message: string;
}

export interface SearchProgress {
  status: 'running' | 'done' | 'failed';
  step: string;
  sources: SourceRun[];
  found: number;
  added: number;
  merged: number;
  skippedChains: number;
  error: string;
}

export interface SearchDeps {
  geocode: () => Promise<SearchArea>;
  /** Only the sources that are ready (have a key, or need none). */
  sources: Partial<Record<SourceName, (type: BusinessType, area: SearchArea) => Promise<FoundCompany[]>>>;
  store: CompanyStore;
  /** Called after every step so the admin page can show progress. */
  report: (progress: SearchProgress) => Promise<void>;
}

/**
 * Runs one search from start to finish. It never throws: every outcome ends up
 * in the progress record. A source that is busy is reported as busy, and if no
 * source answered the whole search is "failed", never "0 found".
 */
export async function runSearch(type: BusinessType, searchId: string, deps: SearchDeps): Promise<SearchProgress> {
  const names = Object.keys(deps.sources) as SourceName[];
  const progress: SearchProgress = {
    status: 'running',
    step: 'Finding the town on the map',
    sources: names.map((source) => ({ source, status: 'waiting', found: 0, message: '' })),
    found: 0, added: 0, merged: 0, skippedChains: 0, error: '',
  };
  const finish = async (status: 'done' | 'failed', step: string, error = '') => {
    progress.status = status;
    progress.step = step;
    progress.error = error;
    await deps.report(progress);
    return progress;
  };

  try {
    await deps.report(progress);
    if (names.length === 0) return await finish('failed', 'Stopped', 'No source is ready. Add a key first.');

    let area: SearchArea;
    try {
      area = await deps.geocode();
    } catch (err) {
      return await finish('failed', 'Stopped', err instanceof Error ? err.message : 'The town lookup failed.');
    }

    const all: FoundCompany[] = [];
    for (const run of progress.sources) {
      run.status = 'running';
      progress.step = `Searching ${run.source}`;
      await deps.report(progress);
      try {
        const list = await deps.sources[run.source]!(type, area);
        // Chains are judged per source: the same shop reported by three sources is not a chain.
        const { kept, dropped } = dropChains(list);
        all.push(...kept);
        run.found = kept.length;
        run.status = 'done';
        progress.skippedChains += dropped;
      } catch (err) {
        run.status = err instanceof SourceBusyError ? 'busy' : 'failed';
        run.message = err instanceof Error ? err.message : 'This source failed.';
      }
      await deps.report(progress);
    }

    if (!progress.sources.some((s) => s.status === 'done')) {
      const busy = progress.sources.find((s) => s.status === 'busy');
      return await finish('failed', 'Stopped', (busy || progress.sources[0]).message);
    }

    progress.step = 'Removing duplicates and saving';
    // No website means no way to find an email address, so those are not kept.
    const withSite = all.filter((c) => !!c.website);
    progress.found = withSite.length;
    await deps.report(progress);
    const saved = await saveFound(deps.store, withSite, { businessType: type.id, searchId });
    progress.added = saved.added;
    progress.merged = saved.merged;
    return await finish('done', 'Finished');
  } catch (err) {
    return await finish('failed', 'Stopped', err instanceof Error ? err.message : 'The search failed.').catch(() => progress);
  }
}
