// Long-form buyer guides. These target question-style searches ("how much does X
// cost", "X vs Y") and are written so the first paragraph answers the question
// directly, which is what search snippets and AI answer engines quote.
//
// No price figures are stated here on purpose: add real ranges only if they
// match what the company actually quotes.

export interface GuideSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: { headers: string[]; rows: string[][] };
}

export interface Guide {
  slug: string;
  /** Short label for cards and breadcrumbs. */
  name: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  keywords: string[];
  /** Direct answer to the question in the title, shown at the top of the page. */
  answer: string;
  sections: GuideSection[];
  faqs: Array<{ question: string; answer: string }>;
  /** Slugs from lib/servicePages.ts. */
  relatedServices: string[];
  published: string;
  updated: string;
}

export const guides: Guide[] = [
  {
    slug: 'ai-agent-development-cost',
    name: 'AI Agent Development Cost',
    title: 'How Much Does AI Agent Development Cost?',
    metaTitle: 'AI Agent Development Cost: What Drives the Price',
    metaDescription: 'What it costs to build a custom AI agent, explained by the factors that set the price: integrations, decision complexity, review controls, and monthly running costs.',
    keywords: [
      'AI agent development cost', 'how much does it cost to build an AI agent', 'custom AI agent pricing',
      'AI agent cost', 'cost of AI agents for business', 'AI agent running costs',
    ],
    answer: 'The cost of a custom AI agent is set mainly by four things: how many systems it connects to, how complex its decisions are, how much human review and compliance control it needs, and how much traffic it handles. An agent that automates one workflow in one or two tools is a small project; a multi-agent system across many systems with approval flows is a large one. On top of the build, every agent has monthly running costs for model usage, hosting, and monitoring.',
    sections: [
      {
        heading: 'What you are paying for',
        paragraphs: ['An AI agent is more than a prompt. Most of the work, and most of the cost, is in connecting the agent safely to your real systems and proving that it behaves correctly.'],
        bullets: [
          'Discovery: mapping the workflow, the edge cases, and what counts as a correct result',
          'Integrations: reading from and writing to your CRM, inbox, ERP, database, or internal APIs',
          'Agent logic: instructions, tools, memory, and the steps the agent follows',
          'Guardrails: permission limits, approval steps, and spending caps',
          'Testing and evaluation: running the agent against real examples before launch',
          'Monitoring: logs, dashboards, and alerts after launch',
        ],
      },
      {
        heading: 'The factors that change the price',
        table: {
          headers: ['Factor', 'Lower cost', 'Higher cost'],
          rows: [
            ['Number of integrations', 'One or two tools with good APIs', 'Many systems, or legacy systems without APIs'],
            ['Decision complexity', 'Clear rules, few exceptions', 'Judgment calls, many edge cases'],
            ['Agents involved', 'One agent, one workflow', 'Several agents handing work to each other'],
            ['Human review', 'Review a sample of results', 'Approval required for every sensitive action'],
            ['Compliance', 'No regulated data', 'HIPAA, GDPR, or audit requirements'],
            ['Data quality', 'Clean, structured data', 'Scattered documents that need cleanup first'],
            ['Volume', 'Hundreds of tasks a month', 'Tens of thousands of tasks a month'],
          ],
        },
      },
      {
        heading: 'Ongoing costs after launch',
        paragraphs: ['Budget for running costs as well as the build. They are usually much smaller than the cost of the manual work the agent replaces, but they do not go away.'],
        bullets: [
          'Model usage: charged by the AI provider per token, so it grows with volume and with how much text each task involves',
          'Hosting: servers, databases, and any vector database',
          'Third-party tools: telephony for voice agents, or paid APIs the agent calls',
          'Maintenance: updates when connected apps change, and improvements as you learn from real usage',
        ],
      },
      {
        heading: 'How to keep the cost down',
        bullets: [
          'Start with one narrow, high-volume workflow instead of a general assistant',
          'Use existing models through an API before considering custom training',
          'Keep a human in the loop at first rather than engineering for every edge case',
          'Use smaller, cheaper models for simple steps and larger models only where needed',
          'Cache repeated work and avoid sending the model more text than the task needs',
        ],
      },
      {
        heading: 'Pricing models you will be offered',
        table: {
          headers: ['Model', 'How it works', 'Best when'],
          rows: [
            ['Fixed price', 'One agreed price for an agreed scope', 'The workflow is well defined'],
            ['Milestone-based', 'Payment at each delivered stage', 'The project has clear phases'],
            ['Time and materials', 'Pay for hours worked', 'Scope is still being discovered'],
            ['Monthly retainer', 'Ongoing team or support for a monthly fee', 'You want continuous improvement after launch'],
          ],
        },
      },
    ],
    faqs: [
      { question: 'Is it cheaper to build an AI agent with a no-code tool?', answer: 'For simple workflows, yes. Tools such as n8n, Make, and Zapier can run a basic agent at low cost. Custom development becomes worth it when the agent needs complex logic, tight security, high volume, or integration with systems those tools do not support well.' },
      { question: 'What is the biggest hidden cost of an AI agent?', answer: 'Integration and testing. Getting a demo to work is fast; making the agent reliable on real data, with real permissions and real exceptions, is where most of the effort goes.' },
      { question: 'How do I know if an AI agent is worth the cost?', answer: 'Estimate the hours your team spends on the workflow each month and what those hours cost, then compare that with the build cost plus monthly running costs. Workflows that are high volume, repetitive, and rules-based usually pay back fastest.' },
      { question: 'How do I get an exact quote?', answer: 'Share the workflow you want to automate, the tools it touches, and your monthly volume. Greatodeal maps the workflow in a free consultation and gives a fixed or milestone-based price before any work starts.' },
    ],
    relatedServices: ['ai-agent-development', 'ai-consulting', 'ai-automation-agency'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'ai-automation-cost-for-small-business',
    name: 'AI Automation Cost for Small Business',
    title: 'How Much Does AI Automation Cost for a Small Business?',
    metaTitle: 'AI Automation Cost for Small Business: A Practical Guide',
    metaDescription: 'What AI automation costs a small business: the three ways to buy it, what drives the price of each, the monthly running costs, and how to work out whether it pays back.',
    keywords: [
      'AI automation cost', 'AI automation for small business', 'how much does AI automation cost',
      'AI automation agency pricing', 'business automation cost', 'AI automation ROI',
    ],
    answer: 'What a small business pays for AI automation depends on which of three routes it takes: off-the-shelf AI tools with a monthly subscription, workflows built on a platform like n8n, Make, or Zapier, or custom-built automation. Subscriptions are the cheapest to start, workflow platforms sit in the middle, and custom builds cost the most up front but have the lowest per-task cost at volume. Most small businesses should start with one high-volume workflow and expand once it has paid for itself.',
    sections: [
      {
        heading: 'The three ways to buy AI automation',
        table: {
          headers: ['Route', 'Up-front cost', 'Running cost', 'Best for'],
          rows: [
            ['Off-the-shelf AI tools', 'Lowest', 'Per-user or per-seat subscription', 'Common needs such as meeting notes or simple chat'],
            ['Workflow platforms (n8n, Make, Zapier)', 'Low to medium', 'Platform fee plus model usage', 'Connecting the apps you already use'],
            ['Custom-built automation', 'Highest', 'Hosting plus model usage', 'Unique processes, high volume, sensitive data'],
          ],
        },
      },
      {
        heading: 'What drives the price',
        bullets: [
          'How many apps and systems are connected',
          'How many steps and exceptions the workflow has',
          'Whether AI needs to read documents, emails, or calls',
          'How many tasks run each month',
          'Whether customer, payment, or health data is involved',
          'How much monitoring and support you want after launch',
        ],
      },
      {
        heading: 'Workflows that usually pay back first',
        bullets: [
          'Answering and following up with new leads within minutes',
          'Answering phone calls and booking appointments',
          'Entering data from invoices, forms, and emails',
          'Sending reminders and chasing overdue payments',
          'Routing support requests and drafting replies',
          'Producing weekly reports from several tools',
        ],
      },
      {
        heading: 'How to work out whether it is worth it',
        paragraphs: [
          'Take the hours your team spends on a task each month and multiply by what an hour of their time costs. That is the monthly cost of doing it by hand. Compare it with the build cost spread over a year, plus the monthly running costs.',
          'Also count what the manual process loses you: leads that were not followed up, calls that were not answered, and errors from retyping data. For many small businesses those losses are larger than the labor cost.',
        ],
      },
      {
        heading: 'Costs people forget',
        bullets: [
          'Model usage fees, which rise with volume',
          'Platform plan upgrades when you exceed task limits',
          'Fixes when a connected app changes its API',
          'Staff time to review results in the first weeks',
        ],
      },
    ],
    faqs: [
      { question: 'Can a small business afford AI automation?', answer: 'Yes. A single workflow on an existing platform is a small project, and it can be expanded later. The key is to pick one task with clear volume and cost, rather than trying to automate everything at once.' },
      { question: 'Should I hire an AI automation agency or do it myself?', answer: 'If the workflow is simple and you have time to learn the tool, doing it yourself is reasonable. An agency is worth it when the workflow is business-critical, involves several systems, or needs error handling and monitoring so it does not fail silently.' },
      { question: 'How long before AI automation pays for itself?', answer: 'It depends on the volume of the task and the cost of the build. High-volume, repetitive workflows pay back fastest. Work out the manual cost per month first, and you can estimate the payback period before you commit.' },
      { question: 'Will I need to replace my current software?', answer: 'Usually not. Most automation connects to the tools you already use through their APIs.' },
    ],
    relatedServices: ['ai-automation-agency', 'n8n-automation', 'ai-voice-agents'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'n8n-vs-zapier-vs-make',
    name: 'n8n vs Zapier vs Make',
    title: 'n8n vs Zapier vs Make: Which Automation Tool Should You Use?',
    metaTitle: 'n8n vs Zapier vs Make: Which Automation Tool to Choose',
    metaDescription: 'n8n vs Zapier vs Make compared on ease of use, pricing model, self-hosting, AI agents, and complexity, with clear advice on which to choose for your business.',
    keywords: [
      'n8n vs Zapier', 'n8n vs Make', 'Zapier vs Make', 'n8n vs Zapier vs Make', 'best workflow automation tool',
      'Zapier alternative', 'self-hosted automation', 'n8n AI agents',
    ],
    answer: 'Choose Zapier if you want the easiest setup and the widest choice of app connections and your volume is low. Choose Make if your workflows have branching logic and you want a lower cost per operation. Choose n8n if you need self-hosting, custom code, high volume, or AI agent workflows, and you have, or can hire, some technical skill.',
    sections: [
      {
        heading: 'Side-by-side comparison',
        table: {
          headers: ['', 'Zapier', 'Make', 'n8n'],
          rows: [
            ['Ease of use', 'Easiest', 'Moderate', 'Most technical'],
            ['App connections', 'Largest library', 'Large library', 'Smaller library, plus any API via HTTP'],
            ['Pricing basis', 'Per task', 'Per operation', 'Per workflow execution, or free when self-hosted'],
            ['Self-hosting', 'No', 'No', 'Yes'],
            ['Custom code', 'Limited', 'Limited', 'JavaScript and Python nodes'],
            ['Complex branching', 'Basic', 'Strong', 'Strong'],
            ['AI agents', 'Available', 'Available', 'Built-in agent nodes with tools and memory'],
            ['Data control', 'Vendor cloud', 'Vendor cloud', 'Your own servers if self-hosted'],
          ],
        },
      },
      {
        heading: 'When Zapier is the right choice',
        bullets: [
          'You are not technical and want something working today',
          'You need a connection to a less common app',
          'Your workflows are short and run a modest number of times',
        ],
      },
      {
        heading: 'When Make is the right choice',
        bullets: [
          'Your workflows branch, loop, or transform data',
          'You want a visual map of a complex scenario',
          'Zapier\'s per-task cost has become too high',
        ],
      },
      {
        heading: 'When n8n is the right choice',
        bullets: [
          'You run high volumes and per-task pricing is expensive',
          'Data must stay on your own infrastructure',
          'You need custom code inside a workflow',
          'You are building AI agents that use several tools',
        ],
      },
      {
        heading: 'When to move beyond all three',
        paragraphs: ['Workflow tools are a good fit for connecting apps. They become a poor fit when the logic is complex enough that the visual workflow is hard to read, when you need automated testing and version control, or when performance matters. At that point custom code is usually cheaper to maintain.'],
      },
    ],
    faqs: [
      { question: 'Is n8n really free?', answer: 'The self-hosted community edition of n8n is free to use, but you pay for the server it runs on and for the time to maintain it. n8n also offers a paid cloud version.' },
      { question: 'Can I migrate from Zapier to n8n?', answer: 'Yes, but workflows have to be rebuilt rather than imported, because the tools structure workflows differently. It is usually worth doing for high-volume workflows where per-task costs are significant.' },
      { question: 'Which tool is best for AI agents?', answer: 'All three offer AI features. n8n gives the most control over an agent\'s tools, memory, and model, which matters as agents become more complex.' },
      { question: 'Can I use more than one tool?', answer: 'Yes. Many businesses keep simple automations in Zapier and run heavier or more sensitive workflows in n8n.' },
    ],
    relatedServices: ['n8n-automation', 'ai-automation-agency', 'ai-agent-development'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'rag-vs-fine-tuning',
    name: 'RAG vs Fine-Tuning',
    title: 'RAG vs Fine-Tuning: Which Does Your AI Project Need?',
    metaTitle: 'RAG vs Fine-Tuning: Differences and When to Use Each',
    metaDescription: 'RAG vs fine-tuning explained in plain language: what each does, how they differ on cost, freshness, and accuracy, and how to decide which your AI project needs.',
    keywords: [
      'RAG vs fine-tuning', 'retrieval augmented generation vs fine tuning', 'when to use RAG',
      'when to fine-tune an LLM', 'what is RAG', 'LLM fine-tuning',
    ],
    answer: 'Use RAG (retrieval-augmented generation) when the AI needs to answer from your own information, especially information that changes or that must be cited. Use fine-tuning when you need the model to behave differently: a consistent tone, a strict output format, or a specialized task. Most business projects should start with RAG, and add fine-tuning only if a specific problem remains.',
    sections: [
      {
        heading: 'What each one does',
        paragraphs: [
          'RAG leaves the model unchanged. When a question comes in, the system searches your documents or database for relevant passages and gives them to the model along with the question. The model answers from that material.',
          'Fine-tuning changes the model itself by training it further on examples you provide. The knowledge or behavior becomes part of the model, so nothing is looked up at question time.',
        ],
      },
      {
        heading: 'Side-by-side comparison',
        table: {
          headers: ['', 'RAG', 'Fine-tuning'],
          rows: [
            ['What changes', 'What the model is shown', 'The model itself'],
            ['Keeping information current', 'Update the documents', 'Retrain the model'],
            ['Citing sources', 'Yes', 'No'],
            ['Up-front effort', 'Build a retrieval pipeline', 'Prepare training data and train'],
            ['Access control per user', 'Possible', 'Not possible'],
            ['Best at', 'Facts and knowledge', 'Style, format, and specialized tasks'],
            ['Main risk', 'Retrieving the wrong passage', 'Outdated or blended knowledge'],
          ],
        },
      },
      {
        heading: 'Choose RAG when',
        bullets: [
          'Answers must come from your documents, policies, or records',
          'The information changes often',
          'Users need to see where an answer came from',
          'Different users may see different documents',
        ],
      },
      {
        heading: 'Choose fine-tuning when',
        bullets: [
          'You need a consistent voice or a strict output format',
          'The task is narrow and repeated at high volume, such as classification',
          'You want a smaller, cheaper model to perform like a larger one on one task',
          'Good prompts and examples have not been enough',
        ],
      },
      {
        heading: 'Using both together',
        paragraphs: ['The two are not exclusive. A common pattern is a model fine-tuned for tone and format that also uses RAG for facts. Start with RAG and good prompts, measure the results, and add fine-tuning only for the gap that remains.'],
      },
    ],
    faqs: [
      { question: 'Is RAG cheaper than fine-tuning?', answer: 'RAG is usually cheaper to start and to keep current, because updating documents costs far less than retraining. Fine-tuning can lower the cost per request at high volume by allowing a smaller model. Which is cheaper overall depends on your volume and how often your information changes.' },
      { question: 'Does RAG stop AI from making things up?', answer: 'It reduces it considerably, because the model answers from retrieved text, but it does not eliminate it. Good retrieval, instructions to answer only from the sources, and testing on real questions are all needed.' },
      { question: 'Do I need a vector database for RAG?', answer: 'Most RAG systems use one, though many start with a vector extension in an existing database such as PostgreSQL. Combining vector search with keyword search often gives the best results.' },
      { question: 'Can I fine-tune a model on my company documents instead of using RAG?', answer: 'You can, but it is rarely the best approach for knowledge. The model cannot cite sources, it goes out of date when documents change, and it cannot restrict information by user.' },
    ],
    relatedServices: ['rag-development', 'generative-ai-development', 'ai-chatbot-development'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'agentic-ai-vs-generative-ai',
    name: 'Agentic AI vs Generative AI',
    title: 'Agentic AI vs Generative AI: What Is the Difference?',
    metaTitle: 'Agentic AI vs Generative AI: The Difference, With Examples',
    metaDescription: 'Agentic AI vs generative AI explained with business examples: generative AI creates content when asked, agentic AI plans and carries out multi-step tasks using tools.',
    keywords: [
      'agentic AI vs generative AI', 'what is agentic AI', 'agentic AI', 'AI agent vs chatbot',
      'agentic AI examples', 'difference between generative AI and agentic AI',
    ],
    answer: 'Generative AI creates content, such as text, images, or code, in response to a prompt. Agentic AI uses a generative model as its reasoning engine, but goes further: it takes a goal, plans the steps, uses tools such as your CRM or email to carry them out, checks the results, and continues until the task is done. In short, generative AI answers; agentic AI acts.',
    sections: [
      {
        heading: 'Side-by-side comparison',
        table: {
          headers: ['', 'Generative AI', 'Agentic AI'],
          rows: [
            ['What it does', 'Produces content when asked', 'Completes tasks toward a goal'],
            ['Interaction', 'One prompt, one response', 'Many steps, often without prompting'],
            ['Use of tools', 'None, or limited', 'Reads and writes to other systems'],
            ['Memory', 'The current conversation', 'Can keep state across steps and sessions'],
            ['Human role', 'Writes prompts, uses the output', 'Sets goals and limits, reviews key actions'],
            ['Main risk', 'Wrong or invented content', 'Wrong actions in real systems'],
          ],
        },
      },
      {
        heading: 'The same task, both ways',
        paragraphs: [
          'Take following up with a new sales lead. With generative AI, a salesperson pastes in the lead\'s details and asks for an email draft, then sends it and updates the CRM by hand.',
          'With agentic AI, the agent notices the new lead, researches the company, scores the lead against your criteria, writes and sends the email, logs it in the CRM, and schedules a follow-up. A person is asked to approve only what you have marked as needing approval.',
        ],
      },
      {
        heading: 'When generative AI is enough',
        bullets: [
          'Drafting emails, posts, and documents',
          'Summarizing calls, meetings, and long documents',
          'Answering questions from a knowledge base',
          'Any task where a person reviews and uses the output',
        ],
      },
      {
        heading: 'When you need agentic AI',
        bullets: [
          'The task has several steps across more than one system',
          'The work is repetitive and high volume',
          'Speed matters, such as replying to leads or support requests',
          'You want the work completed, not just drafted',
        ],
      },
      {
        heading: 'What agentic AI needs to be safe',
        bullets: [
          'Permissions limited to what each agent needs',
          'Human approval for sensitive or irreversible actions',
          'A log of every action and why it was taken',
          'Testing on real examples before launch',
          'Monitoring for errors and cost after launch',
        ],
      },
    ],
    faqs: [
      { question: 'Is agentic AI the same as an AI agent?', answer: 'Closely related. An AI agent is a single system that plans and acts toward a goal. Agentic AI is the broader term for this approach, including systems where several agents work together.' },
      { question: 'Is ChatGPT generative AI or agentic AI?', answer: 'At its core it is generative AI, because it produces responses to prompts. Features that let it browse, run code, or use connected tools give it agentic capabilities.' },
      { question: 'Does agentic AI replace generative AI?', answer: 'No. Agentic AI is built on top of generative models. The generative model does the reasoning and writing; the agent framework adds planning, tools, and memory.' },
      { question: 'Is agentic AI ready for business use?', answer: 'Yes, for well-defined workflows with clear limits and human review of important actions. It works best when it starts with one narrow workflow and expands after that has proved reliable.' },
    ],
    relatedServices: ['ai-agent-development', 'generative-ai-development', 'ai-consulting'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'how-to-choose-an-ai-development-company',
    name: 'How to Choose an AI Development Company',
    title: 'How to Choose an AI Development Company',
    metaTitle: 'How to Choose an AI Development Company: 8 Things to Check',
    metaDescription: 'A practical checklist for choosing an AI development company: proof of production work, how they test accuracy, data security, pricing clarity, and red flags to avoid.',
    keywords: [
      'how to choose an AI development company', 'hire AI development company', 'best AI development company',
      'AI development partner', 'offshore AI development', 'questions to ask an AI agency',
    ],
    answer: 'Choose an AI development company on evidence of production delivery, not on demos or directory rankings. Ask to see systems that are live with real users, how they measure accuracy, how they protect your data, who will actually do the work, and what the project will cost to run after launch. A good partner will also tell you when AI is the wrong tool for a problem.',
    sections: [
      {
        heading: 'Eight things to check',
        bullets: [
          'Production work: live systems with real users, not only prototypes',
          'Relevant experience: similar workflows, industries, or integrations to yours',
          'Evaluation: a clear method for measuring accuracy before and after launch',
          'Security: how data is stored, who can access it, and whether it is used for model training',
          'The team: whether you will work with the engineers who build the system',
          'Pricing: a written scope with a fixed or milestone-based price and an estimate of running costs',
          'Ownership: a contract stating that you own the code and intellectual property',
          'Support: what happens after launch when something breaks or needs improving',
        ],
      },
      {
        heading: 'Questions to ask on the first call',
        bullets: [
          'Can you show me a similar system that is in production?',
          'How will we know whether the AI is accurate enough to launch?',
          'What happens when the AI is unsure or wrong?',
          'Where will our data be stored, and which model providers will see it?',
          'What will this cost each month to run at our volume?',
          'Who will I talk to day to day?',
          'What would make this project fail?',
        ],
      },
      {
        heading: 'Red flags',
        bullets: [
          'Promises of full automation with no human review',
          'A price given before anyone has asked about your workflow',
          'No answer to how accuracy will be tested',
          'Only demos, no production references',
          'Vague answers about data handling',
          'Proposing AI for a problem that a simple rule would solve',
        ],
      },
      {
        heading: 'Onshore, nearshore, or offshore',
        table: {
          headers: ['', 'Onshore', 'Nearshore', 'Offshore'],
          rows: [
            ['Cost', 'Highest', 'Medium', 'Lowest'],
            ['Time-zone overlap', 'Full', 'High', 'Partial, by arrangement'],
            ['Talent pool', 'Limited and competitive', 'Moderate', 'Large'],
            ['What to verify', 'Capacity and price', 'English and process', 'Communication, overlap hours, and contracts'],
          ],
        },
        paragraphs: ['Location matters less than process. Whichever you choose, agree working hours that overlap, a regular demo schedule, and a single point of contact before work starts.'],
      },
      {
        heading: 'Start with a small paid project',
        paragraphs: ['The most reliable test of a development partner is a small, real piece of work: a scoping engagement or a proof of concept on your own data. It shows how they communicate, how they handle problems, and what their work looks like, at a fraction of the cost of a full project.'],
      },
    ],
    faqs: [
      { question: 'Should I choose a large firm or a small AI agency?', answer: 'Large firms suit long, multi-team enterprise programs. Smaller agencies usually suit a focused project better: you work directly with senior engineers, decisions are faster, and costs are lower. Judge either on production work similar to yours.' },
      { question: 'How important are Clutch and directory ratings?', answer: 'They are a useful starting point, but read the reviews themselves, check how recent they are, and ask to speak to a past client. Many directory placements are paid.' },
      { question: 'Is it safe to work with an offshore AI development company?', answer: 'Yes, with the usual safeguards: an NDA and IP assignment in the contract, clear data-handling terms, limited access to production data, and milestone-based payments.' },
      { question: 'What should an AI development proposal include?', answer: 'The scope and what is excluded, the approach and architecture, how accuracy will be measured, a timeline with milestones, the price, an estimate of monthly running costs, and terms for ownership and support.' },
    ],
    relatedServices: ['ai-consulting', 'hire-ai-developers', 'custom-software-development'],
    published: '2026-12-08',
    updated: '2026-12-08',
  },
  {
    slug: 'ai-receptionist-real-estate-dubai',
    name: 'AI Receptionist for Real Estate',
    title: 'AI Receptionist for Real Estate Agencies in Dubai and the UAE',
    metaTitle: 'AI Receptionist for Real Estate in Dubai and the UAE',
    metaDescription: 'How an AI receptionist answers property calls, WhatsApp and website chat day and night, qualifies buyers and tenants, books viewings, and hands hot leads to your agents.',
    keywords: [
      'AI receptionist real estate Dubai', 'AI call agent real estate UAE', 'real estate chatbot Dubai',
      'AI assistant for property agency', 'WhatsApp AI real estate UAE', 'answer property enquiries after hours',
    ],
    answer: 'An AI receptionist for a real estate agency answers every call, WhatsApp message and website chat in seconds, day and night, in the caller\'s language. It is trained on your own listings and website, so it can answer questions about areas, prices and availability, ask the qualifying questions your agents would ask (budget, area, timing, buying or renting), book viewings, and send each lead to the right agent with a short summary. Your agents spend their time on viewings and closing, not on repeat questions.',
    sections: [
      {
        heading: 'Why property agencies lose leads',
        paragraphs: ['Property enquiries are valuable and time-sensitive. Buyers and tenants often contact several agencies at once, in the evening or at weekends, and many go with the first one that answers properly.'],
        bullets: [
          'Calls come in while agents are at viewings or with clients',
          'Portal and WhatsApp enquiries arrive late at night and wait until the morning',
          'The same questions about price, service charges and availability take hours of agent time',
          'Leads are written on paper or in chats and never followed up',
        ],
      },
      {
        heading: 'What the AI receptionist does',
        bullets: [
          'Answers phone calls, WhatsApp and website chat in seconds, 24/7',
          'Speaks the caller\'s language, including English and Arabic',
          'Answers from your own website and listings, and says when a person needs to confirm',
          'Asks qualifying questions: budget, area, bedrooms, move-in date, cash or mortgage',
          'Books viewings and call-backs into your calendar',
          'Sends every lead to your CRM with a short summary, and alerts the agent',
        ],
      },
      {
        heading: 'How it fits your team',
        table: {
          headers: ['Task', 'AI receptionist', 'Your agents'],
          rows: [
            ['First answer to a new enquiry', 'In seconds, any hour', 'Only when free'],
            ['Repeat questions (price, size, service charge)', 'Handles them', 'Freed from them'],
            ['Qualifying the lead', 'Asks the standard questions', 'Get a ready summary'],
            ['Viewings and negotiation', 'Books the slot', 'Do the viewing and close'],
          ],
        },
      },
      {
        heading: 'See it first with a free demo',
        paragraphs: ['Greatodeal builds a demo from your agency\'s own website, so you can call it and hear it answer as your business before deciding anything. If you like it, a short pilot on your real number or website shows how many enquiries it handles in a normal week.'],
      },
    ],
    faqs: [
      { question: 'Will callers know they are talking to an AI?', answer: 'It introduces itself by name for your agency, and if anyone asks whether it is an AI it answers honestly. It can hand the conversation to a person at any time.' },
      { question: 'Can it answer in Arabic?', answer: 'Yes. It answers in the language the caller uses, including English and Arabic.' },
      { question: 'Does it work with property portals and WhatsApp?', answer: 'It answers your phone line, your website chat and your WhatsApp Business number. Enquiries from portals that arrive by call, email or WhatsApp reach it the same way.' },
      { question: 'What if it does not know the answer?', answer: 'It does not guess. It takes the caller\'s details and question, says an agent will confirm, and sends it to your team.' },
    ],
    relatedServices: ['ai-voice-agents', 'ai-chatbot-development', 'ai-agent-development'],
    published: '2026-12-22',
    updated: '2026-12-22',
  },
  {
    slug: 'ai-call-agent-clinics-uae',
    name: 'AI Call Agent for Clinics',
    title: 'AI Call Agent for Clinics in the UAE',
    metaTitle: 'AI Call Agent for Clinics in the UAE: Bookings Day and Night',
    metaDescription: 'How an AI call agent books, moves and reminds clinic appointments by phone, WhatsApp and website chat, answers common questions, and leaves medical decisions to your staff.',
    keywords: [
      'AI call agent clinic UAE', 'AI receptionist clinic Dubai', 'clinic appointment booking AI',
      'medical clinic chatbot UAE', 'dental clinic AI receptionist', 'reduce missed calls clinic',
    ],
    answer: 'An AI call agent for a clinic answers the phone, WhatsApp and website chat at any hour, books and moves appointments, sends reminders, and answers the common questions about services, doctors, timings, location and insurance from your own information. It does not give medical advice: anything clinical is passed to your staff. The result is fewer missed calls, fewer no-shows and a front desk that can focus on the patients in the room.',
    sections: [
      {
        heading: 'The front-desk problem',
        paragraphs: ['Clinic phones ring most when the front desk is busiest. Every missed call can be a patient who books somewhere else.'],
        bullets: [
          'Staff are checking patients in while the phone rings',
          'Evening and weekend calls go to voicemail',
          'Appointment changes and cancellations take many calls',
          'No-shows leave empty slots that could have been filled',
        ],
      },
      {
        heading: 'What the AI call agent handles',
        bullets: [
          'New bookings, changes and cancellations, by phone, WhatsApp or chat',
          'Reminders before the appointment, so fewer patients forget',
          'Questions about services, doctors, opening hours, location and accepted insurance',
          'Answers in the patient\'s language, including English and Arabic',
          'Every conversation saved in your dashboard, with an alert for anything urgent',
        ],
      },
      {
        heading: 'What it does not do',
        paragraphs: ['It never diagnoses or gives medical advice. When a patient describes symptoms or asks a clinical question, it takes their details and passes them to your staff straight away, and tells anyone in an emergency to call emergency services.'],
      },
      {
        heading: 'See it first with a free demo',
        paragraphs: ['Greatodeal builds a demo from your clinic\'s own website, so you can call it and hear how it answers your patients. A short pilot on your real number then shows how many calls it handles outside busy hours.'],
      },
    ],
    faqs: [
      { question: 'Can it book directly into our system?', answer: 'It can book into its own built-in calendar and CRM, and it can be connected to many booking systems. We check your system during the demo.' },
      { question: 'Is patient information kept private?', answer: 'Conversations are stored in your own dashboard and used only to run your clinic\'s assistant. We agree the data rules with you before going live.' },
      { question: 'Can patients still reach a person?', answer: 'Yes. Callers can ask for a person at any time, and urgent or clinical questions are passed to your staff.' },
      { question: 'Does it work for dental and beauty clinics too?', answer: 'Yes. It is trained on each clinic\'s own services, so it works for medical, dental, physiotherapy and aesthetic clinics alike.' },
    ],
    relatedServices: ['ai-voice-agents', 'ai-chatbot-development', 'ai-agent-development'],
    published: '2026-12-22',
    updated: '2026-12-22',
  },
  {
    slug: 'whatsapp-ai-chatbot-uae',
    name: 'WhatsApp AI Chatbot',
    title: 'WhatsApp AI Chatbot for Businesses in the UAE',
    metaTitle: 'WhatsApp AI Chatbot for UAE Businesses: Answer Every Message',
    metaDescription: 'How a WhatsApp AI chatbot trained on your website answers customers in seconds, takes bookings and orders, and passes hot leads to your team, in English and Arabic.',
    keywords: [
      'WhatsApp AI chatbot UAE', 'WhatsApp chatbot Dubai', 'WhatsApp business automation UAE',
      'AI WhatsApp assistant', 'WhatsApp customer service AI', 'WhatsApp booking bot',
    ],
    answer: 'A WhatsApp AI chatbot answers every message on your WhatsApp Business number in seconds, day and night. Trained on your own website, prices and services, it answers questions in the customer\'s language, takes bookings, orders and enquiries, and sends each lead to your team with a summary. In the UAE, where many customers prefer WhatsApp to calls and email, it means no message waits for hours and no customer goes to a competitor because nobody answered.',
    sections: [
      {
        heading: 'Why WhatsApp matters for UAE businesses',
        paragraphs: ['For many customers, WhatsApp is the first and easiest way to contact a business. The difficulty is keeping up: messages arrive all day and night, and a slow answer often means a lost sale.'],
      },
      {
        heading: 'What the chatbot does',
        bullets: [
          'Answers in seconds, at any hour, in English, Arabic and other languages',
          'Uses your own website, price list and policies, not generic answers',
          'Takes bookings, orders and call-back requests',
          'Asks the questions your team needs (what, when, where, budget)',
          'Hands the chat to a person when the customer asks or when it is unsure',
          'Saves every conversation and lead in your dashboard',
        ],
      },
      {
        heading: 'The same assistant on every channel',
        paragraphs: ['The WhatsApp chatbot can be the same assistant that answers your phone calls and your website chat, so customers get the same answers wherever they contact you, and your team sees every conversation in one place.'],
      },
      {
        heading: 'What you need to start',
        bullets: [
          'A WhatsApp Business number (we help you set up the official WhatsApp Business platform)',
          'Your website, or a short document with your services, prices and hours',
          'A person on your team to receive the leads and handovers',
        ],
      },
      {
        heading: 'See it first with a free demo',
        paragraphs: ['Greatodeal builds a demo from your website so you can chat with it and see how it answers as your business, before any setup.'],
      },
    ],
    faqs: [
      { question: 'Is this allowed by WhatsApp?', answer: 'Yes, when it runs on the official WhatsApp Business platform and follows its rules, such as answering customers who message you and using approved templates for messages you start.' },
      { question: 'Can it send messages to customers first?', answer: 'It can send approved template messages, such as booking reminders, to customers who have agreed to hear from you. It is not a tool for bulk unsolicited messages.' },
      { question: 'What happens when it cannot answer?', answer: 'It tells the customer a team member will reply, and alerts your team with the conversation so far.' },
      { question: 'Can I see what it says?', answer: 'Yes. Every conversation is saved in your dashboard, and you can change its instructions at any time.' },
    ],
    relatedServices: ['ai-chatbot-development', 'ai-voice-agents', 'ai-integration-services'],
    published: '2026-12-22',
    updated: '2026-12-22',
  },
];

export function getGuide(slug: string) {
  return guides.find(g => g.slug === slug);
}
