// Good places to start: big, English-friendly cities, each with a kind of
// business that tends to need help answering calls, messages and bookings.
// Germany and Austria are left out on purpose: companies there are never emailed.

export interface BestPlace {
  town: string;
  state: string;
  country: string;
  type: string; // a business type id
  why: string;
}

export const BEST_PLACES: BestPlace[] = [
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'dental', why: 'Many private practices' },
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'real_estate', why: 'Busy lettings and sales market' },
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'law', why: 'Most UK law firms' },
  { town: 'Manchester', state: 'England', country: 'United Kingdom', type: 'salon', why: 'Many salons and clinics' },
  { town: 'Birmingham', state: 'England', country: 'United Kingdom', type: 'clinic', why: 'Second biggest UK city' },
  { town: 'Leeds', state: 'England', country: 'United Kingdom', type: 'home_services', why: 'Trades that miss calls on the job' },
  { town: 'Bristol', state: 'England', country: 'United Kingdom', type: 'gym', why: 'Independent gyms and studios' },
  { town: 'Glasgow', state: 'Scotland', country: 'United Kingdom', type: 'dental', why: 'Biggest city in Scotland' },
  { town: 'Edinburgh', state: 'Scotland', country: 'United Kingdom', type: 'hotel', why: 'Tourism all year' },
  { town: 'Dublin', state: 'Leinster', country: 'Ireland', type: 'dental', why: 'English-speaking, euro' },
  { town: 'New York City', state: 'New York', country: 'United States', type: 'dental', why: 'Biggest US city' },
  { town: 'New York City', state: 'New York', country: 'United States', type: 'law', why: 'Many small law firms' },
  { town: 'Los Angeles', state: 'California', country: 'United States', type: 'salon', why: 'Salons, spas and med spas' },
  { town: 'Los Angeles', state: 'California', country: 'United States', type: 'real_estate', why: 'Large property market' },
  { town: 'Miami', state: 'Florida', country: 'United States', type: 'real_estate', why: 'Fast property market' },
  { town: 'Miami', state: 'Florida', country: 'United States', type: 'clinic', why: 'Private clinics, big spenders' },
  { town: 'Houston', state: 'Texas', country: 'United States', type: 'home_services', why: 'Plumbers, electricians, air conditioning' },
  { town: 'Dallas', state: 'Texas', country: 'United States', type: 'dental', why: 'Fast-growing city' },
  { town: 'Chicago', state: 'Illinois', country: 'United States', type: 'law', why: 'Big legal market' },
  { town: 'Atlanta', state: 'Georgia', country: 'United States', type: 'home_services', why: 'Many home service firms' },
  { town: 'Phoenix', state: 'Arizona', country: 'United States', type: 'car', why: 'Car dealers and garages' },
  { town: 'Toronto', state: 'Ontario', country: 'Canada', type: 'dental', why: 'Biggest city in Canada' },
  { town: 'Toronto', state: 'Ontario', country: 'Canada', type: 'real_estate', why: 'Busy property market' },
  { town: 'Vancouver', state: 'British Columbia', country: 'Canada', type: 'salon', why: 'Salons and spas' },
  { town: 'Sydney', state: 'New South Wales', country: 'Australia', type: 'dental', why: 'Biggest city in Australia' },
  { town: 'Melbourne', state: 'Victoria', country: 'Australia', type: 'gym', why: 'Gyms and studios' },
  { town: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'real_estate', why: 'Very active agencies, English' },
  { town: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'clinic', why: 'Private clinics, rich clients' },
  { town: 'Abu Dhabi', state: 'Abu Dhabi', country: 'United Arab Emirates', type: 'clinic', why: 'Private clinics' },
  { town: 'Singapore', state: '', country: 'Singapore', type: 'clinic', why: 'English-speaking, high spend' },
];
