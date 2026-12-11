import mongoose, { Schema, Document } from 'mongoose';

/** One "Find companies" search and its progress, polled by the admin page. */
export interface ICompanySearch extends Document {
  businessType: string;
  town: string;
  country: string;
  radiusKm: number;
  status: 'running' | 'done' | 'failed';
  step: string;
  sources: Array<{ source: string; status: string; found: number; message: string }>;
  found: number;
  added: number;
  merged: number;
  skippedChains: number;
  error: string;
  createdAt: Date;
  updatedAt: Date;
}

const CompanySearchSchema = new Schema<ICompanySearch>(
  {
    businessType: { type: String, required: true },
    town: { type: String, required: true },
    country: { type: String, required: true },
    radiusKm: { type: Number, required: true },
    status: { type: String, enum: ['running', 'done', 'failed'], default: 'running', index: true },
    step: { type: String, default: 'Starting' },
    sources: { type: [{ source: String, status: String, found: Number, message: String, _id: false }], default: [] },
    found: { type: Number, default: 0 },
    added: { type: Number, default: 0 },
    merged: { type: Number, default: 0 },
    skippedChains: { type: Number, default: 0 },
    error: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model<ICompanySearch>('CompanySearch', CompanySearchSchema);
