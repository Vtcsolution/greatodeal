// The Greatodeal marketing kit shown on Admin → Growth plan: ready-to-copy messages, video scripts, the offer and
// the 30-day plan. Plain words. Every claim must stay true: until there are paying clients, examples are "demos",
// never "clients", and no numbers or reviews are invented.

export interface KitItem {
  id: string;
  title: string;
  /** When and where to use it. */
  use: string;
  /** The text to copy. [Square brackets] are filled in by hand; {company} {town} {type} {missing} are filled by Find Companies. */
  text: string;
}

export interface KitGroup {
  id: string;
  title: string;
  intro: string;
  items: KitItem[];
}

export const NICHES = [
  { name: 'Real estate and property', why: 'Every lead is worth a lot, and many calls come in the evening and at weekends.', show: 'Property demo: answers buyers and tenants, books viewings.' },
  { name: 'Clinics and salons', why: 'Bookings by phone all day, staff busy with patients or clients, missed appointments.', show: 'Clinic demo: books, moves and reminds appointments.' },
  { name: 'Rentals and services (boats, cars, laundry)', why: 'The same price and availability questions, all day, every day.', show: 'Boat, car-finance or laundry demo: prices, availability, bookings.' },
];

export const OFFER = {
  line: 'We built your AI receptionist from your website. Call it now.',
  promise: 'Never miss a call or a lead again, day and night, in English and Arabic.',
  steps: [
    'Free demo, made from their own website, sent the same day.',
    'Free 7-day pilot on their real number or website, no card needed.',
    'Then a one-time setup fee plus a monthly plan by volume of calls and chats (3 plans only).',
  ],
  sequence: [
    'Day 0: email with the ready demo (Find Companies does this by itself).',
    'Day 2: LinkedIn DM, "did you get a chance to try it?"',
    'Day 4: the AI call (Call agent, warm leads first).',
    'Day 7: WhatsApp nudge with a 30-second voice note from Zia.',
  ],
};

export const KIT: KitGroup[] = [
  {
    id: 'email',
    title: 'First emails',
    intro: 'Paste into Find Companies → Email settings. Use one version for a full week, then compare the replies on this page and keep the better one.',
    items: [
      {
        id: 'email-a',
        title: 'Version A: the missed enquiry',
        use: 'Default. Works for most local businesses.',
        text: `Subject: {company}: enquiries that arrive after closing time

Hi,

I had a look at the {company} website and noticed it does not have {missing} yet.

Many customers now call or message in the evening and at weekends, and they often go with the business that answers first.

We build AI assistants for {type} that answer calls, website chat and WhatsApp in seconds, day and night, take bookings, and follow up with every new enquiry.

Can I send you a short demo made for {company}, so you can see it answer as your own business? A one-line reply is enough.

Zia Shafique
Greatodeal
https://greatodeal.com`,
      },
      {
        id: 'email-b',
        title: 'Version B: the demo is already made',
        use: 'Try this one when Version A gets few replies. Short, one question.',
        text: `Subject: I made an AI receptionist for {company}

Hi,

Quick one: we read the {company} website and trained an AI assistant on it. It answers calls, chat and WhatsApp the way your team would, day and night.

Would you like the link, so you can call it and hear it answer as {company}? Just reply "yes".

Zia Shafique
Greatodeal
https://greatodeal.com`,
      },
      {
        id: 'email-follow',
        title: 'Follow-up (one only)',
        use: 'Find Companies → Email settings → follow-up text. Goes 4 days after the first email.',
        text: `Hi,

I wrote a few days ago about an AI assistant that answers enquiries for {company} day and night. I know inboxes get busy, so this is my one and only follow-up.

If you would like to see it, just reply and I will send a short demo made for {company}. If not, no problem at all.

Zia Shafique
Greatodeal`,
      },
    ],
  },
  {
    id: 'linkedin',
    title: 'LinkedIn',
    intro: 'Send 20 to 25 connection requests a day to owners and managers in your 3 niches. Keep the note short; never pitch in the request.',
    items: [
      {
        id: 'li-request',
        title: 'Connection request note',
        use: 'Under 200 characters. Personal, no selling.',
        text: `Hi [first name], I work with [real estate / clinic / rental] businesses in [city] on answering calls and WhatsApp faster. Would be glad to connect.`,
      },
      {
        id: 'li-first',
        title: 'First DM after they accept',
        use: 'The day they accept. The AI in LinkedIn DMs answers their replies.',
        text: `Thanks for connecting, [first name].

Quick question: when someone calls [company] after hours or on a busy day, who picks up?

We build AI receptionists that answer calls, chat and WhatsApp in seconds, trained on the company's own website. I can make one for [company] for free so you can call it and hear it. Want me to?`,
      },
      {
        id: 'li-tried',
        title: 'Day 2: "did you try it?"',
        use: 'Two days after the demo was sent.',
        text: `Hi [first name], did you get a chance to try the demo we made for [company]?

The quickest test: call it and ask what a customer usually asks you. If something is off, tell me and we fix it the same day.`,
      },
      {
        id: 'li-pilot',
        title: 'Offer the pilot',
        use: 'When they liked the demo.',
        text: `Glad you liked it, [first name]. Next step is simple: we put it on your real number or website for 7 days, free, no card. You see every call and chat it handled in your dashboard.

Shall we start on [day]?`,
      },
      {
        id: 'li-last',
        title: 'Last nudge',
        use: 'After a week with no answer. Then stop.',
        text: `Hi [first name], I will not keep chasing. If answering calls and WhatsApp after hours ever becomes a priority for [company], the demo is still here for you. All the best.`,
      },
    ],
  },
  {
    id: 'whatsapp',
    title: 'WhatsApp and calls',
    intro: 'WhatsApp only to businesses that list a business WhatsApp number, or to people who gave you theirs.',
    items: [
      {
        id: 'wa-demo',
        title: 'WhatsApp with the demo',
        use: 'Day 7, or right after a good call. Add a 30-second voice note.',
        text: `Hi [first name], Zia from Greatodeal here. We made an AI receptionist for [company] from your website. You can call it or chat with it here: [demo link]

Ask it anything your customers ask. If you like it, we can put it on your real number for a free 7-day pilot.`,
      },
      {
        id: 'voice-note',
        title: 'Voice note script (30 seconds)',
        use: 'Record on your phone, send after the WhatsApp text.',
        text: `Hi [first name], this is Zia from Greatodeal. I just sent you a link: it is an AI receptionist we made for [company] from your own website. Give it a call and ask it what your customers usually ask. If it sounds good, we can run it on your real number for a week, free. Talk soon.`,
      },
      {
        id: 'call-day5',
        title: 'Pilot day 5: the closing call',
        use: 'Call them yourself on day 5 of the pilot.',
        text: `1. "How has the week been? Did you look at the calls it answered?"
2. Show 2 or 3 real calls or chats from their dashboard, especially ones after hours.
3. "If it keeps doing this every week, would that be worth [monthly price] to you?"
4. Send the price and the setup steps the same day. Offer to start on the 1st of the month.`,
      },
    ],
  },
  {
    id: 'video',
    title: 'Video scripts',
    intro: 'Post 3 a week on LinkedIn, Instagram Reels and YouTube Shorts. Record the screen and your phone; under 60 seconds; captions on. Say "demo" until you have real clients.',
    items: [
      {
        id: 'video-night',
        title: 'Video 1: "I called at 11 pm"',
        use: 'The strongest one. Use a real demo.',
        text: `[0-3s] On screen: "I called a [real estate agency] at 11 pm."
[3-30s] Phone on speaker. Ask the demo a real question ("Do you have a 2-bedroom in [area] under [budget]?"). Let it answer and book a viewing.
[30-45s] Cut to the dashboard: the lead appears, the bell rings, the summary is there.
[45-60s] You on camera: "That was an AI demo we built from their website in a few minutes. If your phone goes quiet after 6 pm, comment DEMO and I will make one for you."`,
      },
      {
        id: 'video-read',
        title: 'Video 2: "It read the whole website"',
        use: 'Shows the speed. Good for LinkedIn.',
        text: `[0-5s] "Give me any business website. Watch."
[5-25s] Screen: paste a website into Demos → Make a demo. Speed up the wait.
[25-50s] Ask the new demo 3 questions from the website (prices, opening hours, services). It answers correctly.
[50-60s] "It read every page and now answers calls, chat and WhatsApp as that business. Want yours? Link in my profile."`,
      },
      {
        id: 'video-before-after',
        title: 'Video 3: before and after',
        use: 'Once you have a pilot with real numbers.',
        text: `[0-5s] "Missed calls last week: [real number]."
[5-20s] Show the business's call log or dashboard from before (with permission, names hidden).
[20-45s] "After 7 days with the AI receptionist: [real number] calls answered, [real number] bookings."
[45-60s] "No new staff. Comment PILOT and I will set up a free 7-day test for you."
Only post with real numbers from a real pilot, with the owner's OK.`,
      },
      {
        id: 'video-arabic',
        title: 'Video 4: English and Arabic',
        use: 'For UAE audiences.',
        text: `[0-5s] "Your customers speak English and Arabic. Does your receptionist?"
[5-40s] Call the demo twice: one question in English, the same in Arabic. It answers both.
[40-60s] "Built from your website, answers day and night. Comment DEMO for yours."`,
      },
    ],
  },
  {
    id: 'proof',
    title: 'Case studies and partners',
    intro: 'Real proof beats everything. And partners bring clients without more outreach from you.',
    items: [
      {
        id: 'case-ask',
        title: 'Ask for a testimonial (first 3 clients)',
        use: 'When you offer the founding-client discount.',
        text: `Hi [first name], you are one of our first clients, so I would like to offer you [discount] off the first [3 months].

In return, after 30 days, could you give us a 1-minute video or a few lines on what changed, with the real numbers from your dashboard? We will only use what you approve.`,
      },
      {
        id: 'case-template',
        title: 'Case study layout',
        use: 'For the website and every sales email, after 30 days with a client.',
        text: `[Company], [city], [kind of business]
Problem: [what went wrong before, in their words]
What we set up: AI receptionist on [phone / website chat / WhatsApp], trained on their website, in [languages].
30 days later: [real number] calls answered, [real number] after hours, [real number] bookings or leads.
In their words: "[short quote, approved by them]"`,
      },
      {
        id: 'partner-agency',
        title: 'Partner pitch: web and marketing agencies',
        use: 'Email or LinkedIn to 5 agencies a week.',
        text: `Hi [first name],

You build websites and ads for [kind of] businesses. We build AI receptionists that answer their calls, chat and WhatsApp day and night, trained on the website you made.

Simple partner deal: you introduce it to your clients, we do the build and support, and you get [20-30]% of every monthly payment for as long as the client stays.

Can I make a free demo for one of your clients so you can see it first?

Zia Shafique
Greatodeal`,
      },
      {
        id: 'partner-group',
        title: 'Talk offer: business groups and associations',
        use: 'Brokers\' groups, clinic associations, chambers of commerce.',
        text: `Hi [name], I would like to offer your members a free 30-minute session: "How to never miss a customer call again, with AI." Live demo, no selling on stage, and a free demo built from each interested member's website. Would that fit one of your next meetings?`,
      },
    ],
  },
];

/** The 30-day plan. Ids are saved when ticked, so keep them stable. */
export const PLAN: Array<{ week: string; steps: Array<{ id: string; text: string; where?: string }> }> = [
  {
    week: 'Week 1: set up',
    steps: [
      { id: 'w1-deploy', text: 'Deploy the latest version on the server' },
      { id: 'w1-niches', text: 'Pick the 3 niches and the cities (UAE first)' },
      { id: 'w1-autopilot', text: 'Add places to Autopilot and switch it on', where: '/admin/dashboard/find-companies' },
      { id: 'w1-email', text: 'Paste email Version A into Email settings', where: '/admin/dashboard/find-companies' },
      { id: 'w1-linkedin', text: 'Connect LinkedIn DMs', where: '/admin/dashboard/linkedin-dms' },
      { id: 'w1-calls', text: 'Top up the call credit and press "Set up the agent"', where: '/admin/dashboard/call-agent' },
      { id: 'w1-auto', text: 'Growth plan → Autopilot: add LinkedIn searches, paste the payment address into your payment service, press "Switch everything on"', where: '/admin/dashboard/growth' },
      { id: 'w1-videos', text: 'Record 3 videos (scripts 1, 2 and 4)' },
    ],
  },
  {
    week: 'Week 2: volume',
    steps: [
      { id: 'w2-requests', text: 'Check the LinkedIn requests go out by themselves (Autopilot tab)' },
      { id: 'w2-demos', text: 'Send 15 demos', where: '/admin/dashboard/demos' },
      { id: 'w2-post', text: 'Post 3 videos' },
      { id: 'w2-pages', text: 'Share the 3 niche pages on LinkedIn (AI receptionist for real estate, clinics, WhatsApp)' },
    ],
  },
  {
    week: 'Week 3: pilots and partners',
    steps: [
      { id: 'w3-pilots', text: 'Watch the free pilots start by themselves on the Deals tab' },
      { id: 'w3-agencies', text: 'Send the partner pitch to 5 agencies' },
      { id: 'w3-groups', text: 'Offer the free talk to 2 business groups' },
      { id: 'w3-email-b', text: 'If replies are low, switch to email Version B' },
    ],
  },
  {
    week: 'Week 4: close',
    steps: [
      { id: 'w4-day5', text: 'Optional: a personal call to pilots on day 5 (their numbers email goes by itself)' },
      { id: 'w4-paid', text: 'Paid clients show as Won by themselves; mark bank transfers with "Mark paid"' },
      { id: 'w4-case', text: 'Write the first case study (with the client\'s OK)' },
      { id: 'w4-review', text: 'Look at this page\'s tip and fix the weakest step' },
    ],
  },
];
