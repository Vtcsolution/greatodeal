export interface AutoPart { key: string; label: string; what: string; on: boolean; ready: boolean; missing: string; href: string }

export interface Deal {
  id: number; demo_id: number; company_id: number | null; li_chat_id: string | null; name: string; email: string;
  stage: 'demo' | 'pilot' | 'won' | 'lost'; plan: string; pilot_at: string | null; pilot_until: string | null; numbers_sent_at: string | null;
  won_at: string | null; paid_until: string | null; paid_total: number; currency: string; note: string; created_at: string; updated_at: string;
}

export interface Closing {
  settings: { isOn: boolean; pilotPlan: string; pilotDays: number };
  payUrl: string;
  plans: Array<{ key: string; label: string; price: number; hasLink: boolean }>;
  currency: string;
  deals: Deal[];
  payments: Array<{ id: number; deal_id: number | null; provider: string; email: string; amount: number; currency: string; plan: string; at: string }>;
  outreach: {
    settings: { inviteOn: boolean; invitesPerDay: number; inviteNote: string; searches: string; searchPlace: string; firstDmOn: boolean; nextInviteAt: string | null; inviteError: string };
    counts: Record<string, number>;
    sentToday: number;
    recent: Array<{ person_id: string; name: string; headline: string; location: string; profile_url: string; state: string; invited_at: string | null; accepted_at: string | null; error: string }>;
  };
  auto: AutoPart[];
}
