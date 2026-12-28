// Suggested places to start: English-friendly countries, their best kinds of
// business, their big cities, and the busy areas inside those cities.
// These are a starting guess, not measured results: watch the Opened and
// Replied numbers and keep what works.
// Germany and Austria are left out on purpose: companies there are never emailed.

export interface BestPlace {
  town: string; // a city, or "Area, City" for one part of a city
  state: string;
  country: string;
  type: string; // a business type id
  why: string;
  km?: number; // how far around to search (25 for a city, less for an area)
}

export interface BestCountry {
  country: string;
  why: string;
  kinds: string[]; // the best business type ids there, best first
}

export const BEST_COUNTRIES: BestCountry[] = [
  { country: 'United States', why: 'Biggest market. Owners are used to cold email and pay for tools that save staff time.', kinds: ['dental', 'home_services', 'law', 'real_estate', 'salon', 'call_center'] },
  { country: 'United Kingdom', why: 'English, many small private firms, same working day as Pakistan mornings.', kinds: ['dental', 'real_estate', 'law', 'salon', 'home_services', 'call_center'] },
  { country: 'Canada', why: 'Like the US but less crowded with offers.', kinds: ['dental', 'real_estate', 'home_services', 'clinic'] },
  { country: 'Australia', why: 'English, high wages, so automation saves real money.', kinds: ['dental', 'home_services', 'gym', 'real_estate'] },
  { country: 'United Arab Emirates', why: 'English at work, rich clients, WhatsApp is used for everything.', kinds: ['real_estate', 'clinic', 'salon', 'car'] },
  { country: 'Ireland', why: 'English-speaking, small friendly market.', kinds: ['dental', 'hotel', 'real_estate'] },
  { country: 'New Zealand', why: 'English, few sellers reach out there.', kinds: ['dental', 'home_services', 'hotel'] },
  { country: 'Singapore', why: 'English, high spend, many private clinics.', kinds: ['clinic', 'dental', 'salon'] },
  { country: 'Saudi Arabia', why: 'Fast-growing private clinics and property, WhatsApp heavy.', kinds: ['clinic', 'real_estate', 'car'] },
  { country: 'Philippines', why: 'The biggest English call center market: many contact centers and BPOs.', kinds: ['call_center'] },
  { country: 'South Africa', why: 'English call centers serving the UK and Australia.', kinds: ['call_center'] },
];

export const BEST_PLACES: BestPlace[] = [
  // United States
  { town: 'New York City', state: 'New York', country: 'United States', type: 'dental', why: 'Biggest US city' },
  { town: 'New York City', state: 'New York', country: 'United States', type: 'law', why: 'Many small law firms' },
  { town: 'Brooklyn', state: 'New York', country: 'United States', type: 'salon', why: 'Area: many independent salons', km: 10 },
  { town: 'Los Angeles', state: 'California', country: 'United States', type: 'salon', why: 'Salons, spas and med spas' },
  { town: 'Los Angeles', state: 'California', country: 'United States', type: 'real_estate', why: 'Large property market' },
  { town: 'Beverly Hills', state: 'California', country: 'United States', type: 'clinic', why: 'Area: cosmetic and private clinics', km: 5 },
  { town: 'San Diego', state: 'California', country: 'United States', type: 'dental', why: 'Many private practices' },
  { town: 'Miami', state: 'Florida', country: 'United States', type: 'real_estate', why: 'Fast property market' },
  { town: 'Miami', state: 'Florida', country: 'United States', type: 'clinic', why: 'Private clinics, big spenders' },
  { town: 'Orlando', state: 'Florida', country: 'United States', type: 'home_services', why: 'Air conditioning and pool firms' },
  { town: 'Tampa', state: 'Florida', country: 'United States', type: 'dental', why: 'Fast-growing city' },
  { town: 'Houston', state: 'Texas', country: 'United States', type: 'home_services', why: 'Plumbers, electricians, air conditioning' },
  { town: 'Dallas', state: 'Texas', country: 'United States', type: 'dental', why: 'Fast-growing city' },
  { town: 'Austin', state: 'Texas', country: 'United States', type: 'gym', why: 'Young city, many studios' },
  { town: 'Chicago', state: 'Illinois', country: 'United States', type: 'law', why: 'Big legal market' },
  { town: 'Atlanta', state: 'Georgia', country: 'United States', type: 'home_services', why: 'Many home service firms' },
  { town: 'Phoenix', state: 'Arizona', country: 'United States', type: 'car', why: 'Car dealers and garages' },
  { town: 'Scottsdale', state: 'Arizona', country: 'United States', type: 'salon', why: 'Area: med spas and salons', km: 10 },
  { town: 'Denver', state: 'Colorado', country: 'United States', type: 'dental', why: 'Growing, many new practices' },
  { town: 'Las Vegas', state: 'Nevada', country: 'United States', type: 'real_estate', why: 'Many agents, fast sales' },
  { town: 'Dallas', state: 'Texas', country: 'United States', type: 'call_center', why: 'Many call centers and sales teams' },
  { town: 'Phoenix', state: 'Arizona', country: 'United States', type: 'call_center', why: 'Many contact centers' },
  { town: 'Tampa', state: 'Florida', country: 'United States', type: 'call_center', why: 'Call centers and insurance sales' },

  // United Kingdom
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'dental', why: 'Many private practices' },
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'real_estate', why: 'Busy lettings and sales market' },
  { town: 'London', state: 'England', country: 'United Kingdom', type: 'law', why: 'Most UK law firms' },
  { town: 'Marylebone, London', state: 'England', country: 'United Kingdom', type: 'clinic', why: 'Area: Harley Street private clinics', km: 5 },
  { town: 'Kensington, London', state: 'England', country: 'United Kingdom', type: 'real_estate', why: 'Area: high-value estate agents', km: 5 },
  { town: 'Shoreditch, London', state: 'England', country: 'United Kingdom', type: 'salon', why: 'Area: independent salons and studios', km: 5 },
  { town: 'Canary Wharf, London', state: 'England', country: 'United Kingdom', type: 'gym', why: 'Area: office workers, many gyms', km: 5 },
  { town: 'Manchester', state: 'England', country: 'United Kingdom', type: 'salon', why: 'Many salons and clinics' },
  { town: 'Birmingham', state: 'England', country: 'United Kingdom', type: 'clinic', why: 'Second biggest UK city' },
  { town: 'Leeds', state: 'England', country: 'United Kingdom', type: 'home_services', why: 'Trades that miss calls on the job' },
  { town: 'Bristol', state: 'England', country: 'United Kingdom', type: 'gym', why: 'Independent gyms and studios' },
  { town: 'Liverpool', state: 'England', country: 'United Kingdom', type: 'dental', why: 'Many cosmetic dentists' },
  { town: 'Glasgow', state: 'Scotland', country: 'United Kingdom', type: 'dental', why: 'Biggest city in Scotland' },
  { town: 'Edinburgh', state: 'Scotland', country: 'United Kingdom', type: 'hotel', why: 'Tourism all year' },
  { town: 'Glasgow', state: 'Scotland', country: 'United Kingdom', type: 'call_center', why: 'Many contact centers' },
  { town: 'Manchester', state: 'England', country: 'United Kingdom', type: 'call_center', why: 'Sales and contact centers' },
  { town: 'Belfast', state: 'Northern Ireland', country: 'United Kingdom', type: 'call_center', why: 'Many contact centers' },

  // Canada
  { town: 'Toronto', state: 'Ontario', country: 'Canada', type: 'dental', why: 'Biggest city in Canada' },
  { town: 'Toronto', state: 'Ontario', country: 'Canada', type: 'real_estate', why: 'Busy property market' },
  { town: 'Mississauga', state: 'Ontario', country: 'Canada', type: 'clinic', why: 'Area: many family clinics', km: 10 },
  { town: 'Vancouver', state: 'British Columbia', country: 'Canada', type: 'salon', why: 'Salons and spas' },
  { town: 'Calgary', state: 'Alberta', country: 'Canada', type: 'home_services', why: 'Many trades, cold winters' },

  // Australia
  { town: 'Sydney', state: 'New South Wales', country: 'Australia', type: 'dental', why: 'Biggest city in Australia' },
  { town: 'Parramatta', state: 'New South Wales', country: 'Australia', type: 'law', why: 'Area: second business centre of Sydney', km: 10 },
  { town: 'Melbourne', state: 'Victoria', country: 'Australia', type: 'gym', why: 'Gyms and studios' },
  { town: 'Brisbane', state: 'Queensland', country: 'Australia', type: 'home_services', why: 'Fast-growing, many trades' },
  { town: 'Gold Coast', state: 'Queensland', country: 'Australia', type: 'real_estate', why: 'Holiday and investor property' },
  { town: 'Perth', state: 'Western Australia', country: 'Australia', type: 'dental', why: 'Rich city, far from rivals' },

  // United Arab Emirates
  { town: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'real_estate', why: 'Very active agencies, English' },
  { town: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'clinic', why: 'Private clinics, rich clients' },
  { town: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'call_center', why: 'Sales call centers for property and banks' },
  { town: 'Business Bay, Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'real_estate', why: 'Area: most agency offices', km: 5 },
  { town: 'Jumeirah, Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'salon', why: 'Area: salons, spas, beauty clinics', km: 5 },
  { town: 'Dubai Marina, Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'gym', why: 'Area: expats, many studios', km: 5 },
  { town: 'Al Quoz, Dubai', state: 'Dubai', country: 'United Arab Emirates', type: 'car', why: 'Area: garages and car showrooms', km: 5 },
  { town: 'Abu Dhabi', state: 'Abu Dhabi', country: 'United Arab Emirates', type: 'clinic', why: 'Private clinics' },
  { town: 'Sharjah', state: 'Sharjah Emirate', country: 'United Arab Emirates', type: 'car', why: 'Big used-car market' },

  // Ireland
  { town: 'Dublin', state: 'Leinster', country: 'Ireland', type: 'dental', why: 'English-speaking, euro' },
  { town: 'Cork', state: 'Munster', country: 'Ireland', type: 'hotel', why: 'Tourism, family-run hotels' },

  // New Zealand
  { town: 'Auckland', state: 'Auckland Region', country: 'New Zealand', type: 'dental', why: 'Biggest city in New Zealand' },
  { town: 'Wellington', state: 'Wellington Region', country: 'New Zealand', type: 'home_services', why: 'Capital, many small trades' },

  // Singapore
  { town: 'Singapore', state: '', country: 'Singapore', type: 'clinic', why: 'English-speaking, high spend' },
  { town: 'Orchard, Singapore', state: '', country: 'Singapore', type: 'salon', why: 'Area: beauty and aesthetic clinics', km: 5 },

  // Philippines and South Africa (call centers)
  { town: 'Makati, Manila', state: 'Metro Manila', country: 'Philippines', type: 'call_center', why: 'Area: many BPO offices', km: 10 },
  { town: 'Cebu City', state: 'Cebu', country: 'Philippines', type: 'call_center', why: 'Second big BPO city' },
  { town: 'Cape Town', state: 'Western Cape', country: 'South Africa', type: 'call_center', why: 'Call centers for the UK and Australia' },
  { town: 'Johannesburg', state: 'Gauteng', country: 'South Africa', type: 'call_center', why: 'Many contact centers' },

  // Saudi Arabia
  { town: 'Riyadh', state: 'Riyadh', country: 'Saudi Arabia', type: 'clinic', why: 'Many new private clinics' },
  { town: 'Jeddah', state: 'Makkah', country: 'Saudi Arabia', type: 'real_estate', why: 'Busy property market' },
];
