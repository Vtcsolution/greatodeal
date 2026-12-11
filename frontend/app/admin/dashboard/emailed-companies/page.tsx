import { redirect } from 'next/navigation';

// The list of emailed companies now lives in a tab of Find companies.
export default function EmailedCompaniesPage() {
  redirect('/admin/dashboard/find-companies?tab=emailed');
}
