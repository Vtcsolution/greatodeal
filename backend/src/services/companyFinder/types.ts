export type SourceName = 'osm' | 'tomtom' | 'geoapify' | 'google';

/** One business as a map source returned it, before duplicates are merged. */
export interface FoundCompany {
  name: string;
  address: string;
  town: string;
  country: string;
  countryCode: string;
  phone: string;
  website: string;
  source: SourceName;
  sourceId: string;
  /** The source itself marks this as part of a brand or chain. */
  brand?: boolean;
  /**
   * Google's terms only allow keeping the place id. For Google rows the name is
   * a placeholder until the company's own website has been read.
   */
  nameProvisional?: boolean;
}

export interface SearchArea {
  lat: number;
  lon: number;
  radiusKm: number;
  town: string;
  country: string;
  countryCode: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** The source is overloaded or unreachable. Never the same as "0 found". */
export class SourceBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceBusyError';
  }
}

export interface SourceDeps {
  fetchImpl: FetchLike;
  /** Resolves when the next polite request to OpenStreetMap servers may go out. */
  osmWait: () => Promise<void>;
}
