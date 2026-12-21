export interface BusinessType {
  id: string;
  label: string;
  /** OpenStreetMap tag filters, any of which matches. */
  osm: Array<[string, string]>;
  /** Free-text query for TomTom and Google. */
  query: string;
  /** Geoapify Places categories. Empty: Geoapify has no category for it and is skipped. */
  geoapify: string[];
  /** OpenStreetMap offices whose name matches this (case ignored), for kinds that are rarely tagged. */
  osmName?: string;
}

export const BUSINESS_TYPES: BusinessType[] = [
  { id: 'clinic', label: 'Clinics', osm: [['amenity', 'clinic'], ['amenity', 'doctors'], ['healthcare', 'clinic']], query: 'medical clinic', geoapify: ['healthcare.clinic_or_praxis'] },
  { id: 'dental', label: 'Dental practices', osm: [['amenity', 'dentist'], ['healthcare', 'dentist']], query: 'dentist', geoapify: ['healthcare.dentist'] },
  { id: 'salon', label: 'Salons and spas', osm: [['shop', 'hairdresser'], ['shop', 'beauty'], ['leisure', 'spa'], ['amenity', 'spa']], query: 'beauty salon', geoapify: ['service.beauty'] },
  { id: 'real_estate', label: 'Real estate agencies', osm: [['office', 'estate_agent']], query: 'real estate agency', geoapify: ['service.estate_agent'] },
  { id: 'car', label: 'Car dealers and garages', osm: [['shop', 'car'], ['shop', 'car_repair']], query: 'car dealer', geoapify: ['commercial.vehicle', 'service.vehicle.repair'] },
  { id: 'law', label: 'Law firms', osm: [['office', 'lawyer']], query: 'law firm', geoapify: ['office.lawyer'] },
  { id: 'gym', label: 'Gyms', osm: [['leisure', 'fitness_centre']], query: 'gym', geoapify: ['sport.fitness.fitness_centre'] },
  { id: 'restaurant', label: 'Restaurants', osm: [['amenity', 'restaurant']], query: 'restaurant', geoapify: ['catering.restaurant'] },
  { id: 'hotel', label: 'Hotels', osm: [['tourism', 'hotel'], ['tourism', 'guest_house']], query: 'hotel', geoapify: ['accommodation.hotel'] },
  {
    id: 'home_services', label: 'Home services',
    osm: [['craft', 'plumber'], ['craft', 'electrician'], ['craft', 'hvac'], ['craft', 'roofer'], ['craft', 'painter'], ['craft', 'carpenter'], ['craft', 'gardener'], ['shop', 'locksmith']],
    query: 'plumber electrician', geoapify: ['service.cleaning', 'service.locksmith'],
  },
  {
    // Hardly any call center is tagged as one on OpenStreetMap, so offices are also matched by name.
    id: 'call_center', label: 'Call centers',
    osm: [['office', 'call_centre'], ['office', 'call_center'], ['office', 'telemarketing']],
    // no backslashes: Overpass reads the pattern inside a quoted string
    osmName: 'call ?cent(er|re)|contact ?cent(er|re)|telemarketing|(^| )bpo( |$)|outsourcing',
    query: 'call center', geoapify: [],
  },
];

export const getBusinessType = (id: string) => BUSINESS_TYPES.find((t) => t.id === id);
