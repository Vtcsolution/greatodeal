import mongoose, { Schema, Document } from 'mongoose';

/** Single settings record for "Find companies". Source keys are stored encrypted. */
export interface IFinderSettings extends Document {
  singleton: string;
  /** source name -> encrypted key (see services/companyFinder/secrets.ts) */
  keys: Map<string, string>;
}

const FinderSettingsSchema = new Schema<IFinderSettings>(
  {
    singleton: { type: String, default: 'main', unique: true },
    keys: { type: Map, of: String, default: {} },
  },
  { timestamps: true }
);

export default mongoose.model<IFinderSettings>('FinderSettings', FinderSettingsSchema);
