import Company, { ICompany } from '../../models/Company';
import { DedupeKeys } from './dedupe';
import { CompanyStore, NewCompany, StoredCompany } from './store';
import { SourceName } from './types';

const toStored = (doc: ICompany): StoredCompany => ({
  id: String(doc._id),
  name: doc.name,
  nameProvisional: doc.nameProvisional,
  address: doc.address,
  town: doc.town,
  country: doc.country,
  countryCode: doc.countryCode,
  phone: doc.phone,
  website: doc.website,
  sources: doc.sources.map((s) => ({ source: s.source as SourceName, sourceId: s.sourceId })),
  domainKey: doc.domainKey,
  phoneKey: doc.phoneKey,
  nameKey: doc.nameKey,
});

export const mongoCompanyStore: CompanyStore = {
  async candidates(keys: DedupeKeys): Promise<StoredCompany[]> {
    const or: Record<string, string>[] = [];
    if (keys.domainKey) or.push({ domainKey: keys.domainKey });
    if (keys.phoneKey) or.push({ phoneKey: keys.phoneKey });
    if (keys.nameKey) or.push({ nameKey: keys.nameKey });
    if (or.length === 0) return [];
    return (await Company.find({ $or: or }).sort({ createdAt: 1 }).limit(50)).map(toStored);
  },

  async insert(company: NewCompany): Promise<StoredCompany> {
    const siteStatus = company.website ? 'pending' : 'no_website';
    return toStored(await Company.create({ ...company, siteStatus }));
  },

  async update(id: string, patch): Promise<void> {
    const set: Record<string, unknown> = { ...patch };
    // A company that had no website and now has one is ready to be read.
    if (patch.website) set.siteStatus = 'pending';
    await Company.updateOne({ _id: id }, { $set: set });
  },
};
