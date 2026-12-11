import mongoose, { Schema, Document } from 'mongoose';

/**
 * A business found by "Find companies". One company is one row, forever:
 * searches merge into the existing row (see services/companyFinder/store.ts).
 */
export interface ICompany extends Document {
  name: string;
  /** True while the name is only a placeholder (Google rows, until the website is read). */
  nameProvisional: boolean;
  address: string;
  town: string;
  country: string;
  countryCode: string;
  phone: string;
  website: string;
  businessType: string;
  sources: Array<{ source: string; sourceId: string }>;
  searchId: string;

  // Duplicate keys
  domainKey: string;
  phoneKey: string;
  nameKey: string;

  // Outreach state. "emailed" is final: a company never returns to "to_send".
  stage: 'to_send' | 'emailed';
  email: string;
  siteStatus: 'pending' | 'read' | 'no_website' | 'unreachable' | 'blocked';
  putAside: boolean;
  unsubscribed: boolean;

  createdAt: Date;
  updatedAt: Date;
}

const CompanySchema = new Schema<ICompany>(
  {
    name: { type: String, required: true },
    nameProvisional: { type: Boolean, default: false },
    address: { type: String, default: '' },
    town: { type: String, default: '' },
    country: { type: String, default: '' },
    countryCode: { type: String, default: '' },
    phone: { type: String, default: '' },
    website: { type: String, default: '' },
    businessType: { type: String, default: '', index: true },
    sources: { type: [{ source: String, sourceId: String, _id: false }], default: [] },
    searchId: { type: String, default: '' },

    domainKey: { type: String, default: '' },
    phoneKey: { type: String, default: '', index: true },
    nameKey: { type: String, default: '', index: true },

    stage: { type: String, enum: ['to_send', 'emailed'], default: 'to_send', index: true },
    email: { type: String, default: '' },
    siteStatus: { type: String, enum: ['pending', 'read', 'no_website', 'unreachable', 'blocked'], default: 'pending' },
    putAside: { type: Boolean, default: false },
    unsubscribed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Database-level backstop for "one row per website": two rows can never share a domain.
CompanySchema.index({ domainKey: 1 }, { unique: true, partialFilterExpression: { domainKey: { $gt: '' } } });

export default mongoose.model<ICompany>('Company', CompanySchema);
