import { Db } from '../config/pg';

/** The first job, as it was posted on LinkedIn (the admin can change it on the Hiring page). */
export const SEO_JOB = [
  'Greatodeal is hiring one person to grow search across our websites and apps.',
  '',
  'You will handle:',
  '- SEO for our websites',
  '- AEO: Google featured snippets and "People also ask"',
  '- GEO: getting us mentioned in ChatGPT, Gemini and Perplexity answers',
  '- App Store and Play Store optimization',
  '- Google Business Profile',
  '- SEO-friendly posts on LinkedIn and Facebook',
  '- A monthly ranking and traffic report',
  '',
  'You need:',
  '- At least 2 years of SEO experience',
  '- A strong portfolio with real results',
  '',
  'Location: On-site, Jail Road Lahore (full-time)',
].join('\n');

/** A string as a SQL literal (for fixed text in migrations only). */
const pgText = (text: string) => `'${text.replace(/'/g, "''")}'`;

/**
 * The PostgreSQL tables of "Find companies", as numbered migrations. Each one
 * runs once and is recorded in finder_migrations. To change the tables later,
 * add a new entry at the end; never edit one that has already run.
 */

const MIGRATIONS: Array<{ id: string; statements: string[] }> = [
  {
    id: '001_find_companies',
    statements: [
      `CREATE TABLE company_searches (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        business_type TEXT NOT NULL,
        town TEXT NOT NULL,
        country TEXT NOT NULL,
        radius_km REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
        step TEXT NOT NULL DEFAULT 'Starting',
        sources JSONB NOT NULL DEFAULT '[]',
        found INTEGER NOT NULL DEFAULT 0,
        added INTEGER NOT NULL DEFAULT 0,
        merged INTEGER NOT NULL DEFAULT 0,
        skipped_chains INTEGER NOT NULL DEFAULT 0,
        error TEXT NOT NULL DEFAULT '',
        lon DOUBLE PRECISION,
        autopilot BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,

      // One company is one row, forever.
      `CREATE TABLE companies (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        name TEXT NOT NULL,
        name_provisional BOOLEAN NOT NULL DEFAULT false,
        address TEXT NOT NULL DEFAULT '',
        town TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '',
        country_code TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        website TEXT NOT NULL DEFAULT '',
        business_type TEXT NOT NULL DEFAULT '',
        sources JSONB NOT NULL DEFAULT '[]',
        search_id INTEGER REFERENCES company_searches (id) ON DELETE SET NULL,

        domain_key TEXT NOT NULL DEFAULT '',
        phone_key TEXT NOT NULL DEFAULT '',
        name_key TEXT NOT NULL DEFAULT '',

        email TEXT NOT NULL DEFAULT '',
        whatsapp TEXT NOT NULL DEFAULT '',
        socials JSONB,
        signals JSONB,
        site_status TEXT NOT NULL DEFAULT 'pending' CHECK (site_status IN ('pending', 'read', 'no_website', 'unreachable', 'blocked')),
        site_error TEXT NOT NULL DEFAULT '',
        site_tries INTEGER NOT NULL DEFAULT 0,
        site_checked_at TIMESTAMPTZ,
        site_next_try_at TIMESTAMPTZ,

        stage TEXT NOT NULL DEFAULT 'to_send' CHECK (stage IN ('to_send', 'emailed')),
        put_aside BOOLEAN NOT NULL DEFAULT false,
        unsubscribed BOOLEAN NOT NULL DEFAULT false,
        unsubscribed_at TIMESTAMPTZ,
        unsub_token TEXT NOT NULL UNIQUE,

        send_state TEXT NOT NULL DEFAULT 'none' CHECK (send_state IN ('none', 'queued', 'sending', 'failed')),
        send_at TIMESTAMPTZ,
        send_mode TEXT NOT NULL DEFAULT 'now' CHECK (send_mode IN ('now', 'at', 'best')),
        send_error TEXT NOT NULL DEFAULT '',
        send_started_at TIMESTAMPTZ,
        queued_by TEXT NOT NULL DEFAULT '',
        auto_queued_at TIMESTAMPTZ,
        follow_up_wanted BOOLEAN NOT NULL DEFAULT false,
        time_zone TEXT NOT NULL DEFAULT '',
        emailed_at TIMESTAMPTZ,
        first_subject TEXT NOT NULL DEFAULT '',
        first_message_id TEXT NOT NULL DEFAULT '',

        follow_up_state TEXT NOT NULL DEFAULT 'none' CHECK (follow_up_state IN ('none', 'queued', 'sending', 'sent', 'failed')),
        follow_up_at TIMESTAMPTZ,
        follow_up_sent_at TIMESTAMPTZ,
        follow_up_error TEXT NOT NULL DEFAULT '',

        opens INTEGER NOT NULL DEFAULT 0,
        first_opened_at TIMESTAMPTZ,
        clicks INTEGER NOT NULL DEFAULT 0,
        first_clicked_at TIMESTAMPTZ,
        result TEXT NOT NULL DEFAULT 'waiting' CHECK (result IN ('waiting', 'replied', 'meeting', 'won', 'not_interested')),
        replied_at TIMESTAMPTZ,

        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      // Database-level backstop for "one row per website": two rows can never share a domain.
      `CREATE UNIQUE INDEX companies_domain_key_uq ON companies (domain_key) WHERE domain_key <> ''`,
      `CREATE INDEX companies_phone_key_ix ON companies (phone_key) WHERE phone_key <> ''`,
      `CREATE INDEX companies_name_key_ix ON companies (name_key) WHERE name_key <> ''`,
      `CREATE INDEX companies_email_ix ON companies (email) WHERE email <> ''`,
      `CREATE INDEX companies_list_ix ON companies (stage, created_at DESC)`,
      `CREATE INDEX companies_send_queue_ix ON companies (send_at) WHERE send_state = 'queued'`,
      `CREATE INDEX companies_follow_up_queue_ix ON companies (follow_up_at) WHERE follow_up_state = 'queued'`,
      `CREATE INDEX companies_site_ix ON companies (site_status)`,
      `CREATE INDEX companies_search_ix ON companies (search_id)`,

      // One row per email sent. UNIQUE (company_id, kind) is the database-level
      // backstop for "one first email per company, ever" and "one follow-up at
      // most". ON DELETE RESTRICT: a company that has an email cannot be deleted.
      `CREATE TABLE company_emails (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
        kind TEXT NOT NULL CHECK (kind IN ('first', 'followup')),
        track_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent')),
        to_address TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        links JSONB NOT NULL DEFAULT '[]',
        message_id TEXT NOT NULL DEFAULT '',
        sent_at TIMESTAMPTZ,
        open_count INTEGER NOT NULL DEFAULT 0,
        first_opened_at TIMESTAMPTZ,
        last_opened_at TIMESTAMPTZ,
        click_count INTEGER NOT NULL DEFAULT 0,
        first_clicked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (company_id, kind)
      )`,

      // A single row of settings (id is always 1). Autopilot starts switched off.
      `CREATE TABLE finder_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        follow_up_body TEXT NOT NULL DEFAULT '',
        follow_up_days INTEGER NOT NULL DEFAULT 4,
        postal_address TEXT NOT NULL DEFAULT '',
        autopilot_on BOOLEAN NOT NULL DEFAULT false,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `INSERT INTO finder_settings (id) VALUES (1)`,

      // Source keys, encrypted before they are stored (services/companyFinder/secrets.ts).
      `CREATE TABLE finder_keys (
        source TEXT PRIMARY KEY,
        secret TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,

      `CREATE TABLE autopilot_places (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        business_type TEXT NOT NULL,
        town TEXT NOT NULL,
        country TEXT NOT NULL,
        radius_km REAL NOT NULL DEFAULT 10,
        due_at TIMESTAMPTZ,
        last_run_at TIMESTAMPTZ,
        last_note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX autopilot_places_uq ON autopilot_places (business_type, lower(town), lower(country))`,
    ],
  },
  {
    // WhatsApp by hand: the message text, and when the admin marked it as sent.
    id: '002_whatsapp',
    statements: [
      `ALTER TABLE companies ADD COLUMN whatsapp_sent_at TIMESTAMPTZ`,
      `ALTER TABLE finder_settings ADD COLUMN whatsapp_text TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // The AI call agent: its calls, its settings, and "never phone this company again".
    id: '003_call_agent',
    statements: [
      `ALTER TABLE companies ADD COLUMN do_not_call BOOLEAN NOT NULL DEFAULT false`,
      // company_id is empty for a test call to the admin's own phone and for a call somebody made to us.
      // ON DELETE RESTRICT: a company that was phoned cannot be deleted, so it is never phoned again by mistake.
      `CREATE TABLE company_calls (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        company_id INTEGER REFERENCES companies (id) ON DELETE RESTRICT,
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'calling', 'done', 'failed', 'cancelled')),
        mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'hand', 'test', 'inbound')),
        call_after TIMESTAMPTZ,
        provider_call_id TEXT NOT NULL DEFAULT '',
        from_number TEXT NOT NULL DEFAULT '',
        to_number TEXT NOT NULL DEFAULT '',
        started_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ,
        seconds INTEGER NOT NULL DEFAULT 0,
        outcome TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        next_step TEXT NOT NULL DEFAULT '',
        contact_name TEXT NOT NULL DEFAULT '',
        contact_email TEXT NOT NULL DEFAULT '',
        callback_time TEXT NOT NULL DEFAULT '',
        transcript TEXT NOT NULL DEFAULT '',
        recording_url TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        info_sent_at TIMESTAMPTZ,
        info_note TEXT NOT NULL DEFAULT '',
        told BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX company_calls_company_ix ON company_calls (company_id)`,
      `CREATE INDEX company_calls_line_ix ON company_calls (call_after) WHERE status = 'queued'`,
      `CREATE INDEX company_calls_provider_ix ON company_calls (provider_call_id) WHERE provider_call_id <> ''`,
      // A single row of settings (id is always 1). Calling by itself starts switched off.
      `CREATE TABLE call_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        from_number TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT 'Sara',
        model TEXT NOT NULL DEFAULT 'gpt-4.1',
        is_on BOOLEAN NOT NULL DEFAULT false,
        warm_only BOOLEAN NOT NULL DEFAULT true,
        countries TEXT NOT NULL DEFAULT '',
        days TEXT NOT NULL DEFAULT '1,2,3',
        hours TEXT NOT NULL DEFAULT '10:00-11:30, 14:00-16:00',
        tries INTEGER NOT NULL DEFAULT 2,
        agent_id TEXT NOT NULL DEFAULT '',
        llm_id TEXT NOT NULL DEFAULT '',
        voice_id TEXT NOT NULL DEFAULT '',
        inbound_agent_id TEXT NOT NULL DEFAULT '',
        inbound_llm_id TEXT NOT NULL DEFAULT '',
        show_number BOOLEAN NOT NULL DEFAULT false,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `INSERT INTO call_settings (id) VALUES (1)`,
    ],
  },
  {
    // How hot the lead is after a call: 0 to 100, and why. Empty when nobody talked.
    id: '004_call_lead_score',
    statements: [
      `ALTER TABLE company_calls ADD COLUMN lead_score INTEGER`,
      `ALTER TABLE company_calls ADD COLUMN lead_reason TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // Most emails in any 24 hours (0: no limit), to stay under the mailbox plan's own limit.
    id: '005_daily_emails',
    statements: [`ALTER TABLE finder_settings ADD COLUMN daily_emails INTEGER NOT NULL DEFAULT 0`],
  },
  {
    // The demo CRM: after a yes on the phone the company's own demo workspace is made there and its login is emailed.
    id: '006_demo_crm',
    statements: [
      `ALTER TABLE call_settings ADD COLUMN crm_url TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE company_calls ADD COLUMN demo_sent_at TIMESTAMPTZ`,
      `ALTER TABLE company_calls ADD COLUMN demo_note TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE company_calls ADD COLUMN demo_url TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE company_calls ADD COLUMN demo_tries INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // A demo waits for the admin's OK ('ready'), then for the company's own daytime ('approved'), then it is 'sent'.
    // Until then its login is kept encrypted in demo_data.
    id: '007_demo_approval',
    statements: [
      `ALTER TABLE company_calls ADD COLUMN demo_state TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE company_calls ADD COLUMN demo_send_at TIMESTAMPTZ`,
      `ALTER TABLE company_calls ADD COLUMN demo_data TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // The demo engine runs beside the website on the same server. demo_id: the demo's number in it (to train or open it).
    // demo_auto: approved demos need no OK from the admin; they go out at the company's time by themselves.
    id: '008_demo_engine',
    statements: [
      `ALTER TABLE company_calls ADD COLUMN demo_id INTEGER`,
      `ALTER TABLE call_settings ADD COLUMN demo_auto BOOLEAN NOT NULL DEFAULT false`,
    ],
  },
  {
    // The email conversation with a company: the details email, the demo email (no password kept) and the admin's replies.
    id: '009_company_mail',
    statements: [
      `CREATE TABLE company_mail (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        to_address TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX company_mail_company_ix ON company_mail (company_id)`,
    ],
  },
  {
    // What a company did in its demo (signed in, opened a page, chatted, called), read from the demo engine.
    // event_id: the event's number there, so nothing is kept twice. demo_seen: the last number we have read.
    id: '010_demo_activity',
    statements: [
      `CREATE TABLE demo_activity (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        call_id INTEGER NOT NULL REFERENCES company_calls (id) ON DELETE CASCADE,
        event_id INTEGER NOT NULL UNIQUE,
        kind TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX demo_activity_call_ix ON demo_activity (call_id)`,
      `ALTER TABLE call_settings ADD COLUMN demo_seen INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // Deal desk: every reply of a company gets an answer written by the AI at once (sent by itself or by
    // the admin), and a deal that goes quiet gets a short nudge. their_message_id keeps one answer per email.
    id: '011_deal_desk',
    statements: [
      `CREATE TABLE deal_answers (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'answer' CHECK (kind IN ('answer', 'nudge')),
        their_message_id TEXT NOT NULL DEFAULT '',
        their_from TEXT NOT NULL DEFAULT '',
        their_subject TEXT NOT NULL DEFAULT '',
        their_text TEXT NOT NULL DEFAULT '',
        their_at TIMESTAMPTZ,
        intent TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        to_address TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        whatsapp TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'drafting' CHECK (state IN ('drafting', 'ready', 'sent', 'skipped', 'failed')),
        tries INTEGER NOT NULL DEFAULT 0,
        hold BOOLEAN NOT NULL DEFAULT false,
        send_at TIMESTAMPTZ,
        sent_at TIMESTAMPTZ,
        error TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX deal_answers_company_ix ON deal_answers (company_id)`,
      `CREATE UNIQUE INDEX deal_answers_message_ux ON deal_answers (company_id, their_message_id) WHERE their_message_id <> ''`,
      `CREATE TABLE deal_settings (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        auto_send BOOLEAN NOT NULL DEFAULT true,
        delay_min INTEGER NOT NULL DEFAULT 5,
        booking_link TEXT NOT NULL DEFAULT '',
        whatsapp TEXT NOT NULL DEFAULT '923011060841',
        offer TEXT NOT NULL DEFAULT '',
        signer TEXT NOT NULL DEFAULT 'Zia Shafique',
        nudges INTEGER NOT NULL DEFAULT 2,
        nudge_days INTEGER NOT NULL DEFAULT 2
      )`,
      `INSERT INTO deal_settings (id) VALUES (1)`,
      `ALTER TABLE companies ADD COLUMN deal_nudges INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // Hiring: jobs, the people who email their CV to career@/hr@, their files, and the AI's ranking of each one.
    id: '012_hiring',
    statements: [
      `CREATE TABLE hiring_jobs (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        open BOOLEAN NOT NULL DEFAULT true,
        since DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE hiring_settings (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        addresses TEXT NOT NULL DEFAULT 'career@greatodeal.com, hr@greatodeal.com',
        mailbox_user TEXT NOT NULL DEFAULT '',
        mailbox_pass TEXT NOT NULL DEFAULT '',
        last_check_at TIMESTAMPTZ,
        last_ok_at TIMESTAMPTZ,
        last_error TEXT NOT NULL DEFAULT ''
      )`,
      `INSERT INTO hiring_settings (id) VALUES (1)`,
      `CREATE TABLE applicants (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        job_id INTEGER NOT NULL REFERENCES hiring_jobs (id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        from_name TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        cv_text TEXT NOT NULL DEFAULT '',
        unread_files TEXT NOT NULL DEFAULT '',
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        ai_state TEXT NOT NULL DEFAULT 'waiting' CHECK (ai_state IN ('waiting', 'done', 'failed')),
        ai_tries INTEGER NOT NULL DEFAULT 0,
        ai_error TEXT NOT NULL DEFAULT '',
        score INTEGER,
        verdict TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        years NUMERIC,
        job_now TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        review JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'shortlisted', 'interview', 'rejected', 'hired')),
        notes TEXT NOT NULL DEFAULT '',
        told BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX applicants_job_email_ux ON applicants (job_id, lower(email))`,
      `CREATE TABLE applicant_mails (
        message_id TEXT PRIMARY KEY,
        applicant_id INTEGER REFERENCES applicants (id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE applicant_files (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        applicant_id INTEGER NOT NULL REFERENCES applicants (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        mime TEXT NOT NULL DEFAULT 'application/octet-stream',
        size INTEGER NOT NULL DEFAULT 0,
        data BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX applicant_files_ix ON applicant_files (applicant_id)`,
      `INSERT INTO hiring_jobs (title, description, since) VALUES ('SEO, AEO and GEO Specialist (On-site, Lahore)', ${pgText(SEO_JOB)}, DATE '2026-12-01')`,
    ],
  },
  {
    // LinkedIn DMs: the admin's LinkedIn connected through the messaging service; every reply to our DMs is
    // answered by the AI within the hour (a random wait, like a person), demos made and sent from the chat.
    id: '013_linkedin_dms',
    statements: [
      `CREATE TABLE li_settings (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        dsn TEXT NOT NULL DEFAULT '',
        api_key TEXT NOT NULL DEFAULT '',
        account_id TEXT NOT NULL DEFAULT '',
        account_name TEXT NOT NULL DEFAULT '',
        is_on BOOLEAN NOT NULL DEFAULT false,
        delay_min INTEGER NOT NULL DEFAULT 10,
        delay_max INTEGER NOT NULL DEFAULT 55,
        hours_from INTEGER NOT NULL DEFAULT 0,
        hours_to INTEGER NOT NULL DEFAULT 24,
        time_zone TEXT NOT NULL DEFAULT 'Asia/Karachi',
        daily_cap INTEGER NOT NULL DEFAULT 60,
        only_ours BOOLEAN NOT NULL DEFAULT true,
        last_poll_at TIMESTAMPTZ,
        last_ok_at TIMESTAMPTZ,
        last_error TEXT NOT NULL DEFAULT ''
      )`,
      `INSERT INTO li_settings (id) VALUES (1)`,
      `CREATE TABLE li_chats (
        chat_id TEXT PRIMARY KEY,
        person_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        headline TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL DEFAULT '',
        profile_url TEXT NOT NULL DEFAULT '',
        profile TEXT NOT NULL DEFAULT '',
        profile_at TIMESTAMPTZ,
        website TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        we_started BOOLEAN NOT NULL DEFAULT false,
        last_at TIMESTAMPTZ,
        paused BOOLEAN NOT NULL DEFAULT false,
        stage TEXT NOT NULL DEFAULT 'talking' CHECK (stage IN ('talking', 'demo', 'meeting', 'won', 'lost')),
        summary TEXT NOT NULL DEFAULT '',
        demo_id INTEGER,
        demo_page TEXT NOT NULL DEFAULT '',
        demo_data TEXT NOT NULL DEFAULT '',
        demo_note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE li_messages (
        message_id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES li_chats (chat_id) ON DELETE CASCADE,
        from_us BOOLEAN NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        at TIMESTAMPTZ NOT NULL
      )`,
      `CREATE INDEX li_messages_chat_ix ON li_messages (chat_id, at)`,
      `CREATE TABLE li_replies (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES li_chats (chat_id) ON DELETE CASCADE,
        their_message_id TEXT NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        intent TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'held', 'sent', 'skipped', 'failed')),
        why TEXT NOT NULL DEFAULT '',
        send_at TIMESTAMPTZ,
        sent_at TIMESTAMPTZ,
        tries INTEGER NOT NULL DEFAULT 0,
        error TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX li_replies_message_ux ON li_replies (chat_id, their_message_id)`,
    ],
  },
  {
    // Demos made by hand on the Demos page: the admin types the company, its email and one prompt; calls, chat and
    // WhatsApp of the demo all learn that prompt and the company's website. mode 'demo' keeps them out of Calls.
    id: '014_hand_demos',
    statements: [
      `ALTER TABLE company_calls DROP CONSTRAINT company_calls_mode_check`,
      `ALTER TABLE company_calls ADD CONSTRAINT company_calls_mode_check CHECK (mode IN ('auto', 'hand', 'test', 'inbound', 'demo'))`,
      `ALTER TABLE company_calls ADD COLUMN demo_brief TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // Growth plan: the weekly targets, the numbers the admin types by hand each week (LinkedIn requests, videos,
    // meetings, pilots, paid clients) and the 30-day plan's ticked steps. Everything else is counted from the data.
    id: '015_growth',
    statements: [
      `CREATE TABLE growth_settings (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        targets JSONB NOT NULL DEFAULT '{}',
        checks JSONB NOT NULL DEFAULT '[]',
        started_on DATE
      )`,
      `INSERT INTO growth_settings (id) VALUES (1)`,
      `CREATE TABLE growth_weeks (
        week_start DATE PRIMARY KEY,
        li_requests INTEGER NOT NULL DEFAULT 0,
        videos INTEGER NOT NULL DEFAULT 0,
        meetings INTEGER NOT NULL DEFAULT 0,
        pilots INTEGER NOT NULL DEFAULT 0,
        clients INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    // Closing by itself: every demo sent becomes a deal; a yes starts a free pilot (the demo goes live for some days),
    // the pilot gets its real numbers and the pay links, a payment marks it won and keeps the plan running.
    // LinkedIn connection requests go out by themselves to the people of the searches, and a first DM after a yes.
    id: '016_closing',
    statements: [
      `CREATE TABLE close_settings (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        is_on BOOLEAN NOT NULL DEFAULT false,
        pilot_plan TEXT NOT NULL DEFAULT 'starter',
        pilot_days INTEGER NOT NULL DEFAULT 7,
        pay_token TEXT NOT NULL DEFAULT ''
      )`,
      `INSERT INTO close_settings (id) VALUES (1)`,
      `CREATE TABLE deals (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        demo_id INTEGER NOT NULL UNIQUE,
        company_id INTEGER REFERENCES companies (id) ON DELETE SET NULL,
        call_id INTEGER REFERENCES company_calls (id) ON DELETE SET NULL,
        li_chat_id TEXT REFERENCES li_chats (chat_id) ON DELETE SET NULL,
        name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        stage TEXT NOT NULL DEFAULT 'demo' CHECK (stage IN ('demo', 'pilot', 'won', 'lost')),
        plan TEXT NOT NULL DEFAULT '',
        pilot_at TIMESTAMPTZ,
        pilot_until DATE,
        numbers_sent_at TIMESTAMPTZ,
        last_day_sent_at TIMESTAMPTZ,
        won_at TIMESTAMPTZ,
        paid_until DATE,
        paid_total NUMERIC NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX deals_email_ix ON deals (lower(email))`,
      `CREATE INDEX deals_company_ix ON deals (company_id)`,
      `CREATE TABLE deal_payments (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        deal_id INTEGER REFERENCES deals (id) ON DELETE SET NULL,
        ref TEXT NOT NULL UNIQUE,
        provider TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        amount NUMERIC NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT '',
        plan TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `ALTER TABLE li_settings ADD COLUMN invite_on BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE li_settings ADD COLUMN invites_per_day INTEGER NOT NULL DEFAULT 20`,
      `ALTER TABLE li_settings ADD COLUMN invite_note TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE li_settings ADD COLUMN searches TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE li_settings ADD COLUMN search_place TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE li_settings ADD COLUMN place_ids TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE li_settings ADD COLUMN search_next INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE li_settings ADD COLUMN search_cursors TEXT NOT NULL DEFAULT '{}'`,
      `ALTER TABLE li_settings ADD COLUMN first_dm_on BOOLEAN NOT NULL DEFAULT true`,
      `ALTER TABLE li_settings ADD COLUMN next_invite_at TIMESTAMPTZ`,
      `ALTER TABLE li_settings ADD COLUMN relations_at TIMESTAMPTZ`,
      `ALTER TABLE li_settings ADD COLUMN invite_error TEXT NOT NULL DEFAULT ''`,
      `CREATE TABLE li_invites (
        person_id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        headline TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        profile_url TEXT NOT NULL DEFAULT '',
        search TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'found' CHECK (state IN ('found', 'sent', 'accepted', 'messaged', 'failed', 'skipped')),
        invited_at TIMESTAMPTZ,
        accepted_at TIMESTAMPTZ,
        chat_id TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX li_invites_state_ix ON li_invites (state, created_at)`,
    ],
  },
  {
    // answers at once, any hour; people who gave a phone, email or profile kept apart until contacted
    id: '017_contact_shared',
    statements: [
      `ALTER TABLE deal_settings ADD COLUMN reply_now BOOLEAN NOT NULL DEFAULT true`,
      `ALTER TABLE companies ADD COLUMN contact_details JSONB`,
      `ALTER TABLE companies ADD COLUMN contact_shared_at TIMESTAMPTZ`,
      `ALTER TABLE companies ADD COLUMN contact_done_at TIMESTAMPTZ`,
      `ALTER TABLE li_chats ADD COLUMN contact_details JSONB`,
      `ALTER TABLE li_chats ADD COLUMN contact_shared_at TIMESTAMPTZ`,
      `ALTER TABLE li_chats ADD COLUMN contact_done_at TIMESTAMPTZ`,
      `CREATE INDEX companies_contact_ix ON companies (contact_shared_at) WHERE contact_shared_at IS NOT NULL`,
    ],
  },
  {
    // plan prices Sara and the answers quote; on a call, the quickest way to reach them and where their customers come from
    id: '018_plans',
    statements: [
      `ALTER TABLE deal_settings ADD COLUMN plans JSONB NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE company_calls ADD COLUMN best_contact TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE company_calls ADD COLUMN lead_source TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // calling switched off until a day: it switches itself back on then (holidays)
    id: '019_call_resume',
    statements: [`ALTER TABLE call_settings ADD COLUMN resume_at TIMESTAMPTZ`],
  },
  {
    // an address that bounced ("user unknown"): no more emails or follow-ups to it
    id: '020_bounces',
    statements: [
      `ALTER TABLE companies ADD COLUMN bounced_at TIMESTAMPTZ`,
      `ALTER TABLE companies ADD COLUMN bounce_reason TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // a demo asked for on our website's contact form: made and emailed at once, no OK and no calling hours
    id: '021_form_demos',
    statements: [`ALTER TABLE company_calls ADD COLUMN auto_send BOOLEAN NOT NULL DEFAULT false`],
  },
  {
    // a second, cheaper voice line (Telnyx). line: 'auto' = the first line, and the cheaper one when its balance runs out;
    // 'telnyx' = only the cheaper line; 'retell' = only the first line. provider: which line made the call.
    id: '022_telnyx_line',
    statements: [
      `ALTER TABLE company_calls ADD COLUMN provider TEXT NOT NULL DEFAULT 'retell'`,
      `ALTER TABLE call_settings ADD COLUMN line TEXT NOT NULL DEFAULT 'auto'`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_number TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_app_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_assistant_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_inbound_assistant_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_voice TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE call_settings ADD COLUMN telnyx_model TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // phone demos: a prospect's business gets its own number, answered by an after-hours agent made for it.
    // Its calls (recording, summary, hot/warm/cold), the visits it booked, and the sample-call MP3s are kept here.
    id: '023_phone_demos',
    statements: [
      `CREATE TABLE phone_demos (
        id SERIAL PRIMARY KEY, token TEXT NOT NULL UNIQUE, hook_secret TEXT NOT NULL UNIQUE, business TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'hvac',
        city TEXT NOT NULL DEFAULT '', prospect_name TEXT NOT NULL DEFAULT '', owner_name TEXT NOT NULL DEFAULT 'the owner', number TEXT NOT NULL DEFAULT '',
        days TEXT NOT NULL DEFAULT '0,1,2,3,4,5', hours TEXT NOT NULL DEFAULT '08:00-18:00', time_zone TEXT NOT NULL DEFAULT 'America/Chicago',
        alert_email TEXT NOT NULL DEFAULT '', alert_whatsapp BOOLEAN NOT NULL DEFAULT true, assistant_id TEXT NOT NULL DEFAULT '', setup_sig TEXT NOT NULL DEFAULT '',
        setup_error TEXT NOT NULL DEFAULT '', set_up_at TIMESTAMPTZ, samples_on BOOLEAN NOT NULL DEFAULT true, caller_assistant_id TEXT NOT NULL DEFAULT '',
        sample_pending TEXT NOT NULL DEFAULT '', sample_started_at TIMESTAMPTZ, sample_tries INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
      `CREATE TABLE phone_demo_calls (
        id SERIAL PRIMARY KEY, demo_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'calling', call_sid TEXT NOT NULL DEFAULT '', call_control_id TEXT NOT NULL DEFAULT '',
        conversation_id TEXT NOT NULL DEFAULT '', from_number TEXT NOT NULL DEFAULT '', to_number TEXT NOT NULL DEFAULT '', sample TEXT NOT NULL DEFAULT '',
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(), ended_at TIMESTAMPTZ, duration_sec INTEGER NOT NULL DEFAULT 0, transcript TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', details JSONB NOT NULL DEFAULT '{}', emergency BOOLEAN NOT NULL DEFAULT false,
        alerted_at TIMESTAMPTZ, booked TEXT NOT NULL DEFAULT '', recording BYTEA, recording_mime TEXT NOT NULL DEFAULT '', recording_tries INTEGER NOT NULL DEFAULT 0)`,
      `CREATE INDEX phone_demo_calls_demo ON phone_demo_calls (demo_id, started_at)`,
      `CREATE TABLE phone_demo_bookings (
        id SERIAL PRIMARY KEY, demo_id INTEGER NOT NULL, call_id INTEGER, slot_start TIMESTAMPTZ NOT NULL, slot_text TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', area TEXT NOT NULL DEFAULT '', problem TEXT NOT NULL DEFAULT '',
        down_since TEXT NOT NULL DEFAULT '', emergency BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
      `CREATE TABLE phone_demo_files (
        id SERIAL PRIMARY KEY, demo_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT 'audio/mpeg',
        bytes BYTEA NOT NULL, call_id INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (demo_id, kind))`,
    ],
  },
  {
    // a sample call that could not be placed is shown apart from the agent's own state (the number still answers)
    id: '024_phone_demo_sample_error',
    statements: [`ALTER TABLE phone_demos ADD COLUMN sample_error TEXT NOT NULL DEFAULT ''`],
  },
];

let ready: Promise<void> | null = null;

async function run(db: Db): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS finder_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT id FROM finder_migrations')).rows.map((r) => r.id as string));
  for (const migration of MIGRATIONS) {
    if (done.has(migration.id)) continue;
    // One batch: either the whole migration and its record are saved, or nothing is.
    await db.exec([...migration.statements, `INSERT INTO finder_migrations (id) VALUES ('${migration.id}')`].join('; '));
  }
}

/** Creates or updates the tables. Safe to call many times; it only does the work once. */
export function ensureFinderSchema(db: Db): Promise<void> {
  if (!ready) {
    ready = run(db).catch((err) => {
      ready = null; // let the next call try again
      throw err;
    });
  }
  return ready;
}

/** Tests start from an empty database each time. */
export function forgetSchemaForTests(): void {
  ready = null;
}
