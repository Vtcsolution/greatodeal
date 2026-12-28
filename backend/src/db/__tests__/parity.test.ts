import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db } from '../../config/pg';
import { pgDriver } from '../pgMongooseDriver';
import Admin from '../../models/Admin';
import Blog, { ensureBlogSlugs } from '../../models/Blog';
import Comment from '../../models/Comment';
import Contact from '../../models/ContactModel';
import EmailLog from '../../models/EmailLog';
import FollowUpTemplate from '../../models/FollowUpTemplate';
import MailboxState from '../../models/MailboxState';
import MailMessage from '../../models/MailMessage';
import Notification from '../../models/Notification';
import PageContent from '../../models/PageContent';
import PageVisit from '../../models/PageVisit';
import Project from '../../models/Project';
import Prospect from '../../models/Prospect';

// The same work is done twice with the site's real models: once on a real
// MongoDB (a throwaway database on this computer, removed afterwards) and once
// on PostgreSQL. Both must give the same answers. When no MongoDB is running
// here, the comparison is skipped and only the PostgreSQL run is checked.
// All people and companies are invented, on ".example" addresses.

const MONGO = `mongodb://127.0.0.1:27017/gd_parity_${process.pid}_${Date.now()}`;
const oid = (n: number) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const day = (d: number, time = '10:00:00.000') => new Date(`2026-03-${String(d).padStart(2, '0')}T${time}Z`);

const FIXED_IDS = new Set(Array.from({ length: 400 }, (_, i) => oid(i).toHexString()));

/** Makes two runs comparable: ids and times that are made on the spot differ between runs. */
function plain(value: unknown): unknown {
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v).sort()) if (key !== 'updatedAt' && key !== '__v') out[key] = walk(v[key]);
      return out;
    }
    if (typeof v === 'string' && /^[0-9a-f]{24}$/.test(v) && !FIXED_IDS.has(v)) return '<new id>';
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Math.abs(Date.now() - Date.parse(v)) < 10 * 60_000) return '<now>';
    return v;
  };
  return walk(JSON.parse(JSON.stringify(value)));
}
const unordered = (list: unknown[]) => [...(plain(list) as unknown[])].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

async function errorCode(work: () => Promise<unknown>): Promise<unknown> {
  try {
    await work();
    return 'no error';
  } catch (err: any) {
    return err?.code ?? err?.name;
  }
}

/** Everything the site does with its data, in miniature. Returns what came back. */
async function scenario(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  await Promise.all([Admin, Blog, Comment, Contact, EmailLog, FollowUpTemplate, MailboxState, MailMessage, Notification, PageContent, PageVisit, Project, Prospect].map((m: any) => m.init()));

  /* ----- blogs ----- */
  const categories = ['Technology', 'Enterprise', 'Technology', 'Industry', 'Technology', 'Enterprise'];
  for (let i = 0; i < 6; i++) {
    await Blog.create({
      _id: oid(10 + i), title: `Post number ${i} about the web`, excerpt: `Short ${i}`, fullContent: `<p>Long text ${i}</p>`,
      category: categories[i], author: 'Sam Writer', image: `/uploads/p${i}.jpg`, featured: i % 2 === 0, trending: i === 1,
      // Two posts in the same second, one exactly on the second: their order must still be right.
      date: i === 4 ? day(5, '10:00:00.000') : i === 5 ? day(5, '10:00:00.250') : day(1 + i),
      views: i * 3, backlinks: i === 2 ? [{ text: 'Home', url: 'https://greatodeal.example' }] : [], createdAt: day(1 + i),
    });
  }
  out.blogSlugs = plain(await Blog.find().sort({ _id: 1 }).select('slug'));
  // Same title again: the slug hook must pick a new slug.
  const twin = await Blog.create({ _id: oid(20), title: 'Post number 0 about the web', excerpt: 'x', fullContent: 'y', category: 'Industry', author: 'Sam Writer', image: '/a.jpg', date: day(20), createdAt: day(20) });
  out.twinSlug = twin.slug;
  out.duplicateSlug = await errorCode(() => Blog.collection.insertOne({ _id: oid(21), title: 'Raw', slug: twin.slug }));

  out.blogPage = plain(await Blog.find({ category: 'Technology' }).select('-fullContent').sort({ date: -1 }).skip(1).limit(2));
  out.blogAllByDate = plain((await Blog.find().sort({ date: -1 }).select('_id')).map((b) => b._id));
  out.blogCount = await Blog.countDocuments({ category: 'Technology' });
  out.blogFeatured = plain(await Blog.find({ featured: true }).sort({ date: -1 }).limit(3).select('title featured'));
  out.blogBySlug = plain(await Blog.findOne({ slug: 'post-number-3-about-the-web' }));
  out.blogById = plain(await Blog.findById(oid(12)));
  out.blogByIdText = plain(await Blog.findById(oid(12).toHexString()).select('title backlinks'));
  out.blogMissing = await Blog.findById(oid(399));
  out.blogViews = plain(await Blog.findByIdAndUpdate(oid(12), { $inc: { views: 1 } }, { new: true }).select('views'));
  out.blogViewsOld = plain(await Blog.findByIdAndUpdate(oid(12), { $inc: { views: 1 } }).select('views'));
  out.blogEdited = plain(await Blog.findByIdAndUpdate(oid(13), { title: 'New title', featured: true }, { new: true, runValidators: true }));
  out.blogDateRange = plain((await Blog.find({ date: { $gte: day(5, '10:00:00.000'), $lt: day(6, '23:00:00.000') } }).sort({ date: 1 })).map((b) => b._id));
  out.blogRelated = plain(await Blog.find({ category: 'Technology', _id: { $ne: oid(10) } }).sort({ views: -1 }).limit(2).select('title views'));
  out.blogIn = plain((await Blog.find({ _id: { $in: [oid(10), oid(15), oid(398)] } }).sort({ _id: 1 }).lean()).map((b) => b.title));
  out.blogDistinct = (await Blog.distinct('category')).sort();
  out.blogExists = plain(await Blog.exists({ slug: twin.slug }));
  out.blogDeleted = plain(await Blog.findByIdAndDelete(oid(15)).select('title'));
  out.blogCountAfter = await Blog.countDocuments();
  // Old posts without a slug get one on startup.
  await Blog.collection.insertOne({ _id: oid(22), title: 'An old post without slug', excerpt: 'e', fullContent: 'f', category: 'Industry', author: 'Sam', image: '/b.jpg', date: day(2), createdAt: day(2) });
  await Blog.collection.insertOne({ _id: oid(23), title: 'An old post without slug', slug: '', excerpt: 'e', fullContent: 'f', category: 'Industry', author: 'Sam', image: '/b.jpg', date: day(2), createdAt: day(2) });
  await ensureBlogSlugs();
  out.backfilled = plain(await Blog.find({ _id: { $in: [oid(22), oid(23)] } }).sort({ _id: 1 }).select('slug'));

  /* ----- comments ----- */
  await Comment.insertMany([
    { _id: oid(30), blogId: oid(10), username: 'Ann', comment: 'Nice', likes: 2, createdAt: day(3) },
    { _id: oid(31), blogId: oid(10), parentId: oid(30), username: 'Bob', comment: 'Agree', createdAt: day(4) },
    { _id: oid(32), blogId: oid(11), username: 'Cy', comment: 'Hm', isApproved: false, createdAt: day(5) },
  ]);
  out.comments = plain(await Comment.find({ blogId: oid(10), parentId: null }).sort({ createdAt: -1 }));
  out.replies = plain(await Comment.find({ parentId: oid(30) }).sort({ createdAt: 1 }));
  out.commentLiked = plain(await Comment.findByIdAndUpdate(oid(30), { $inc: { likes: 1 } }, { new: true }));
  out.commentsGone = (await Comment.deleteMany({ $or: [{ _id: oid(30) }, { parentId: oid(30) }] })).deletedCount;
  out.commentsLeft = await Comment.countDocuments();

  /* ----- contacts (leads) ----- */
  const leads = [
    { n: 40, fullName: 'Ann Able', email: 'Ann@Shop.example', leadStatus: 'warm', source: 'contact_form', status: 'new', sent: day(2), next: day(4), opens: 0 },
    { n: 41, fullName: 'Bob Baker', email: 'bob@bakery.example', leadStatus: 'cold', source: 'lead_finder', status: 'replied', sent: day(2), next: day(4), opens: 3 },
    { n: 42, fullName: 'Cy Cole', email: 'cy@cole.example', leadStatus: 'cold', source: 'lead_finder', status: 'new', sent: null, next: null, opens: 0 },
    { n: 43, fullName: 'Di Dunn', email: 'di@dunn.example', leadStatus: 'urgent', source: 'contact_form', status: 'new', sent: day(3), next: day(9), opens: 1, unsubscribed: true },
    { n: 44, fullName: 'Ed Eyre', email: 'ed+x@eyre.example', leadStatus: 'cold', source: 'contact_form', status: 'new', sent: day(1), next: day(3), opens: 0, dealClosed: true },
    { n: 45, fullName: 'Flo Fox', email: 'flo@fox.example', leadStatus: 'warm', source: 'contact_form', status: 'new', sent: day(1), next: day(2), opens: 0 },
  ];
  for (const l of leads) {
    await Contact.create({
      _id: oid(l.n), fullName: l.fullName, email: l.email, services: 'Website', message: 'Hello', leadStatus: l.leadStatus, source: l.source, status: l.status,
      followUpEnabled: true, lastEmailSentAt: l.sent, nextFollowUpAt: l.next, emailOpens: l.opens, unsubscribed: !!l.unsubscribed, dealClosed: !!l.dealClosed, createdAt: day(l.n - 39),
    });
  }
  // A contact written long ago, before some of today's fields existed.
  await Contact.collection.insertOne({ _id: oid(46), fullName: 'Old Timer', email: 'old@timer.example', services: 'App', message: 'Hi', status: 'new', lastEmailSentAt: day(1), createdAt: day(1, '08:00:00.000') });

  out.leadList = plain((await Contact.find().sort({ createdAt: -1 })).map((c) => c.fullName));
  out.leadPage = plain(await Contact.find({ status: 'new' }).sort({ createdAt: -1 }).skip(1).limit(2).select('fullName status'));
  out.leadCounts = [await Contact.countDocuments(), await Contact.countDocuments({ status: 'new' }), await Contact.countDocuments({ status: 'replied' }), await Contact.countDocuments({ dealClosed: true })];
  out.followUpWaiting = plain((await Contact.find({
    status: { $ne: 'replied' }, dealClosed: { $ne: true }, unsubscribed: { $ne: true }, lastEmailSentAt: { $ne: null },
  }).sort({ createdAt: 1 })).map((c) => c.fullName));
  out.followUpDue = plain((await Contact.find({
    followUpEnabled: true, unsubscribed: false, dealClosed: { $ne: true }, status: { $ne: 'replied' }, nextFollowUpAt: { $lte: day(4) },
  }).sort({ nextFollowUpAt: 1 })).map((c) => c.fullName));
  const mailFrom = (address: string) => Contact.findOne({ email: new RegExp(`^${address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
  out.byMailAnyCase = plain((await mailFrom('ann@shop.example'))?.fullName);
  out.byMailPlus = plain((await mailFrom('ed+x@eyre.example'))?.fullName);
  out.byMailNotPart = plain(await mailFrom('shop.example'));
  out.byMailDotIsNotAny = plain(await mailFrom('annXshop.example'));
  out.leadOpened = plain(await Contact.findByIdAndUpdate(oid(40), { $inc: { emailOpens: 1 }, $set: { lastOpenedAt: day(6) } }, { new: true }).select('emailOpens lastOpenedAt'));
  out.leadManyChanged = plain(await Contact.updateMany({ leadStatus: 'cold' }, { $set: { followUpEnabled: false } }));
  out.leadManySame = plain(await Contact.updateMany({ leadStatus: 'cold' }, { $set: { followUpEnabled: false } }));
  out.leadUnset = plain(await Contact.findByIdAndUpdate(oid(45), { $unset: { nextFollowUpAt: 1 }, $set: { followUpStage: 2 } }, { new: true }));
  const saved = await Contact.findById(oid(42));
  saved!.status = 'replied';
  saved!.repliedAt = day(7);
  await saved!.save();
  out.leadSaved = plain(await Contact.findById(oid(42)).lean());
  out.leadByStatus = unordered(await Contact.aggregate([{ $group: { _id: '$leadStatus', count: { $sum: 1 } } }]));
  out.leadBySource = unordered(await Contact.aggregate([{ $group: { _id: '$source', count: { $sum: 1 } } }]));
  out.leadSearch = plain((await Contact.find({ $or: [{ fullName: /b/i }, { email: /FOX/i }] }).sort({ _id: 1 })).map((c) => c.fullName));
  out.leadBadValue = await errorCode(() => Contact.create({ fullName: 'X', email: 'x@x.example', services: 's', message: 'm', leadStatus: 'boiling' }));

  /* ----- projects (money) ----- */
  const projects = [
    { n: 60, name: 'Shop site', budget: 5000, paid: 2000, start: new Date('2026-01-15T00:00:00Z'), expenses: [{ label: 'Hosting', amount: 120 }, { label: 'Design', amount: 380.5 }] },
    { n: 61, name: 'Booking app', budget: 12000, paid: 12000, start: new Date('2026-01-20T00:00:00Z'), expenses: [] },
    { n: 62, name: 'Landing page', budget: 900, paid: 0, start: new Date('2025-11-02T00:00:00Z'), expenses: [{ label: 'Photos', amount: 60 }] },
    { n: 63, name: 'Old portal', budget: 7000, paid: 7000, start: new Date('2024-06-01T00:00:00Z'), expenses: [{ label: 'Server', amount: 900 }] },
  ];
  for (const p of projects) {
    await Project.create({
      _id: oid(p.n), contactId: oid(40), clientName: 'Ann Able', clientEmail: 'ann@shop.example', projectName: p.name, projectType: 'Web',
      budget: p.budget, amountPaidByClient: p.paid, startDate: p.start, expenses: p.expenses, createdAt: day(p.n - 59),
    });
  }
  const strip = (rows: any[]) => (plain(rows) as any[]).map((row) => JSON.parse(JSON.stringify(row, (k, v) => (k === '_id' && typeof v === 'string' && v === '<new id>' ? undefined : v))));
  out.money = plain(await Project.aggregate([
    { $project: { budget: 1, amountPaidByClient: 1, expensesTotal: { $sum: '$expenses.amount' } } },
    { $group: { _id: null, totalRevenue: { $sum: '$budget' }, totalCollected: { $sum: '$amountPaidByClient' }, totalExpenses: { $sum: '$expensesTotal' } } },
  ]));
  out.moneyByMonth = plain(await Project.aggregate([
    { $match: { startDate: { $gte: new Date('2025-06-01T00:00:00Z') } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$startDate' } }, revenue: { $sum: '$budget' }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]));
  out.moneyByYear = plain(await Project.aggregate([
    { $group: { _id: { $year: '$startDate' }, revenue: { $sum: '$budget' }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]));
  out.topProjects = plain(await Project.find().sort({ budget: -1 }).limit(3).select('projectName clientName budget currency status startDate'));
  const project = await Project.findById(oid(61));
  project!.expenses.push({ label: 'Licence', amount: 45, date: day(9) } as any);
  project!.milestones.push({ title: 'Launch', done: false } as any);
  await project!.save();
  out.projectGrown = strip([await Project.findById(oid(61)).lean()]);
  out.projectsOfContact = plain((await Project.find({ contactId: oid(40) }).sort({ createdAt: -1 })).map((p) => p.projectName));

  /* ----- email log ----- */
  await EmailLog.insertMany([
    { _id: oid(80), contactId: oid(40), trackingId: 't-80', type: 'manual_reply', to: 'ann@shop.example', subject: 'Hello', html: '<p>a</p>', status: 'sent', messageId: '<m80@greatodeal.example>', createdAt: day(2) },
    { _id: oid(81), contactId: oid(41), trackingId: 't-81', type: 'auto_followup', to: 'bob@bakery.example', subject: 'Again', html: '<p>b</p>', status: 'failed', error: 'refused', followUpStage: 1, createdAt: day(3) },
    { _id: oid(82), contactId: oid(40), trackingId: 't-82', type: 'auto_followup', to: 'ann@shop.example', subject: 'More', html: '<p>c</p>', status: 'sent', messageId: null, createdAt: day(4) },
  ]);
  out.duplicateTracking = await errorCode(() => EmailLog.create({ trackingId: 't-80', type: 'manual_reply', to: 'a@a.example', subject: 's', html: 'h' }));
  out.opened = plain(await EmailLog.findOneAndUpdate(
    { trackingId: 't-80' },
    { $inc: { openCount: 1 }, $set: { opened: true, lastOpenedAt: day(5) }, $push: { opens: { at: day(5), ip: '203.0.113.7' } } },
    { new: true },
  ));
  out.logCounts = [await EmailLog.countDocuments({ status: 'sent' }), await EmailLog.countDocuments({ opened: true })];
  out.logsWithMessageId = plain(await EmailLog.find({ messageId: { $exists: true, $ne: null } }).select('messageId opened openCount lastOpenedAt').sort({ createdAt: -1 }).lean());
  out.logsOfContact = plain(await EmailLog.find({ contactId: oid(40) }).sort({ createdAt: -1 }).limit(200).select('-html'));

  /* ----- follow-up templates, page text, mailbox state (create-or-update) ----- */
  const template = (subject: string) => FollowUpTemplate.findOneAndUpdate(
    { leadStatus: 'cold', stage: 1 },
    { leadStatus: 'cold', stage: 1, delayHours: 48, subject, body: 'Hi {{name}}', active: true },
    { new: true, upsert: true },
  );
  out.templateNew = plain(await template('First'));
  out.templateChanged = plain(await template('Second'));
  out.templateCount = await FollowUpTemplate.countDocuments();
  out.templateTwice = await errorCode(() => FollowUpTemplate.create({ leadStatus: 'cold', stage: 1, delayHours: 1, subject: 's', body: 'b' }));
  out.templates = plain(await FollowUpTemplate.find({ leadStatus: 'cold', active: true }).sort({ stage: 1 }));

  const pageText = (fields: Record<string, string>) => PageContent.findOneAndUpdate({ page: 'home' }, { $set: { fields } }, { new: true, upsert: true });
  out.pageNew = plain(Object.fromEntries((await pageText({ heroTitle: 'Welcome', heroText: 'We build' }))!.fields as any));
  out.pageChanged = plain(Object.fromEntries((await pageText({ heroTitle: 'Hello' }))!.fields as any));
  out.pageRead = plain(await PageContent.findOne({ page: 'home' }));

  await MailboxState.updateOne({ folder: 'INBOX' }, { $set: { lastUid: 10 } }, { upsert: true });
  await MailboxState.updateOne({ folder: 'INBOX' }, { $set: { lastUid: 25 } }, { upsert: true });
  out.mailboxState = plain(await MailboxState.find().select('folder lastUid -_id').lean());

  /* ----- mailbox ----- */
  await MailMessage.insertMany([
    { _id: oid(100), folder: 'inbox', uid: 1, messageId: '<a@x.example>', from: 'ann@shop.example', fromName: 'Ann Able', subject: 'Price for a shop', textBody: 't', htmlBody: '<p>h</p>', date: day(3), read: false },
    { _id: oid(101), folder: 'inbox', uid: 2, messageId: '<b@x.example>', from: 'bob@bakery.example', fromName: 'Bob', subject: 'Re: Again', inReplyTo: '<m80@greatodeal.example>', date: day(4), read: true, contactId: oid(41) },
    { _id: oid(102), folder: 'sent', messageId: '<c@x.example>', from: 'info@greatodeal.example', to: 'ann@shop.example', subject: 'Our price (draft)', date: day(5), read: true },
  ]);
  const search = (text: string) => MailMessage.find({ folder: 'inbox', $or: [{ subject: new RegExp(text, 'i') }, { from: new RegExp(text, 'i') }, { fromName: new RegExp(text, 'i') }] })
    .sort({ date: -1 }).select('-htmlBody -textBody').lean();
  out.mailList = plain(await MailMessage.find({ folder: 'inbox' }).sort({ date: -1 }).skip(0).limit(20).select('-htmlBody -textBody').lean());
  out.mailSearch = plain(await search('ABLE'));
  out.mailSearchDot = plain((await search('b.b')).map((m) => m.subject));
  // a search with a part SQL cannot say ([...] in the pattern) inside $or, next to exact parts: the bounce clean-up
  out.mailRoughOr = plain((await MailMessage.find({
    $or: [
      { folder: 'bounced', bounceDone: { $ne: true } },
      { folder: { $in: ['inbox', 'spam'] }, $or: [{ from: /^(ann|mailer-?daemon)([+@.]|$)/i }, { fromName: /^(mail delivery)/i }] },
    ],
  }).sort({ date: -1 }).lean()).map((m) => m.subject));
  out.mailRoughNot = plain((await MailMessage.find({ folder: 'inbox', $nor: [{ from: /^[ab]nn@/i }] }).lean()).map((m) => m.subject));
  out.mailUnread = await MailMessage.countDocuments({ folder: 'inbox', read: false });
  out.mailKnown = plain(await MailMessage.exists({ messageId: '<a@x.example>' }));
  out.mailMoved = plain(await MailMessage.findByIdAndUpdate(oid(100), { folder: 'trash', read: true }, { new: true }).select('folder read'));
  out.mailTrashEmptied = (await MailMessage.deleteMany({ folder: 'trash' })).deletedCount;

  /* ----- notifications ----- */
  await Notification.create({ _id: oid(120), type: 'new_lead', title: 'New lead', message: 'Ann wrote', contactId: oid(40), meta: { from: 'form', score: 3 }, createdAt: day(2) });
  await Notification.create({ _id: oid(121), type: 'email_opened', title: 'Opened', message: 'Ann opened', read: true, createdAt: day(3) });
  out.notes = plain(await Notification.find().sort({ createdAt: -1 }).limit(50));
  out.notesUnread = await Notification.countDocuments({ read: false });
  out.notesAllRead = plain(await Notification.updateMany({ read: false }, { read: true }));

  /* ----- page visits (analytics) ----- */
  const visits: any[] = [];
  const places = [['Germany', 'DE'], ['Germany', 'DE'], ['Germany', 'DE'], ['France', 'FR'], ['France', 'FR'], ['Spain', 'ES']];
  const paths = ['/', '/', '/', '/', '/pricing', '/pricing', '/blog'];
  const browsers = ['Chrome', 'Chrome', 'Chrome', 'Chrome', 'Safari', 'Safari', 'Firefox'];
  for (let i = 0; i < 28; i++) {
    visits.push({
      _id: oid(200 + i), sessionId: `s${i % 9}`, path: paths[i % 7], country: places[i % 6][0], countryCode: places[i % 6][1],
      device: i % 5 === 0 ? 'mobile' : 'desktop', browser: browsers[i % 7], duration: 10 + i * 3, scrollDepth: (i * 7) % 100,
      createdAt: day(1 + (i % 12), `${String(i % 24).padStart(2, '0')}:15:00.000`),
    });
  }
  await PageVisit.insertMany(visits);
  const match = { createdAt: { $gte: day(4, '00:00:00.000') } };
  out.visitTotals = plain(await PageVisit.aggregate([
    { $match: match },
    { $group: { _id: null, totalVisits: { $sum: 1 }, uniqueSessions: { $addToSet: '$sessionId' }, avgDuration: { $avg: '$duration' }, avgScrollDepth: { $avg: '$scrollDepth' } } },
    { $project: { _id: 0, totalVisits: 1, uniqueVisitors: { $size: '$uniqueSessions' }, avgDuration: 1, avgScrollDepth: 1 } },
  ]));
  out.visitCountries = plain(await PageVisit.aggregate([
    { $match: match }, { $group: { _id: { country: '$country', countryCode: '$countryCode' }, count: { $sum: 1 } } },
    { $sort: { count: -1 } }, { $limit: 10 }, { $project: { _id: 0, country: '$_id.country', countryCode: '$_id.countryCode', count: 1 } },
  ]));
  out.visitDevices = unordered(await PageVisit.aggregate([{ $match: match }, { $group: { _id: '$device', count: { $sum: 1 } } }, { $project: { _id: 0, device: '$_id', count: 1 } }]));
  out.visitPages = plain(await PageVisit.aggregate([
    { $match: match }, { $group: { _id: '$path', count: { $sum: 1 }, avgDuration: { $avg: '$duration' } } },
    { $sort: { count: -1 } }, { $limit: 10 }, { $project: { _id: 0, path: '$_id', count: 1, avgDuration: 1 } },
  ]));
  out.visitBrowsers = plain(await PageVisit.aggregate([
    { $match: match }, { $group: { _id: '$browser', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 6 }, { $project: { _id: 0, browser: '$_id', count: 1 } },
  ]));
  out.visitDays = plain(await PageVisit.aggregate([
    { $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } }, { $project: { _id: 0, date: '$_id', count: 1 } },
  ]));
  out.visitRecent = plain(await PageVisit.find(match).sort({ createdAt: -1 }).limit(5).lean());
  out.visitUpdated = plain(await PageVisit.findOneAndUpdate({ sessionId: 's3', path: '/' }, { $set: { duration: 999 } }, { new: true, sort: { createdAt: -1 } }).select('duration createdAt'));

  /* ----- prospects (many create-or-update in one go) ----- */
  const batch = (rating: number) => Prospect.bulkWrite(['p1', 'p2', 'p3'].map((placeId, i) => ({
    updateOne: {
      filter: { placeId },
      update: { $set: { name: `Cafe ${i}`, address: `${i} Road`, rating: rating + i, ratingCount: 10 * i, lastReviewDate: i === 1 ? day(2) : null, keyword: 'cafe', location: 'Leeds' } },
      upsert: true,
    },
  })));
  const first = await batch(3);
  const second = await batch(4);
  out.prospectBatches = [[first.upsertedCount, first.matchedCount, first.modifiedCount], [second.upsertedCount, second.matchedCount, second.modifiedCount]];
  out.prospects = plain(await Prospect.find({ keyword: 'cafe', location: 'Leeds' }).sort({ ratingCount: -1 }).select('-_id placeId name rating ratingCount imported lastReviewDate').lean());
  out.prospectTwice = await errorCode(() => Prospect.create({ placeId: 'p1', name: 'Copy' }));

  /* ----- admins ----- */
  const admin = await Admin.create({ _id: oid(300), email: 'boss@greatodeal.example', password: 'Test-Only-Pass-1', name: 'Boss', createdAt: day(1) });
  await Admin.create({ _id: oid(301), email: 'helper@greatodeal.example', password: 'Test-Only-Pass-2', name: 'Helper', accessLevel: 'operator', createdAt: day(2) });
  out.passwordHidden = admin.password !== 'Test-Only-Pass-1';
  const login = await Admin.findOne({ email: 'boss@greatodeal.example' });
  out.passwordChecks = [await (login as any).comparePassword('Test-Only-Pass-1'), await (login as any).comparePassword('wrong')];
  out.team = plain(await Admin.find().select('-password').sort({ createdAt: 1 }));
  out.me = plain(await Admin.findById(oid(300)).select('-password'));
  out.adminTwice = await errorCode(() => Admin.create({ email: 'boss@greatodeal.example', password: 'Test-Only-Pass-3' }));
  login!.name = 'The Boss';
  await login!.save();
  out.passwordStillWorks = await ((await Admin.findById(oid(300))) as any).comparePassword('Test-Only-Pass-1');
  out.adminRemoved = (await Admin.deleteOne({ _id: oid(301) })).deletedCount;
  out.adminCount = await Admin.countDocuments();

  return out;
}

let fromMongo: Record<string, unknown> | null = null;
let fromPostgres: Record<string, unknown> | null = null;

test('the site models run on a real MongoDB (reference answers)', async (t) => {
  try {
    await mongoose.connect(MONGO, { serverSelectionTimeoutMS: 1500 });
  } catch {
    await mongoose.disconnect().catch(() => undefined);
    t.skip('no MongoDB on this computer');
    return;
  }
  try {
    fromMongo = await scenario();
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('the site models run on PostgreSQL', async () => {
  const lite = new PGlite();
  const db: Db = {
    async query(text, params) {
      const result = await lite.query(text, params as any[]);
      return { rows: result.rows as any[], rowCount: result.affectedRows ?? result.rows.length };
    },
    async exec(sql) {
      await lite.exec(sql);
    },
  };
  mongoose.setDriver(pgDriver(() => db));
  await mongoose.connect('postgres');
  try {
    fromPostgres = await scenario();
  } finally {
    await mongoose.disconnect();
    await lite.close();
  }
  assert.equal(fromPostgres.blogCount, 3);
  assert.equal(fromPostgres.duplicateSlug, 11000);
  assert.equal(fromPostgres.adminTwice, 11000);
  assert.deepEqual(fromPostgres.passwordChecks, [true, false]);
});

test('PostgreSQL gives the same answers as MongoDB', (t) => {
  if (!fromMongo || !fromPostgres) {
    t.skip('needs both runs');
    return;
  }
  for (const key of Object.keys(fromMongo)) {
    assert.deepEqual(fromPostgres[key], fromMongo[key], `different answer for "${key}"`);
  }
  assert.deepEqual(Object.keys(fromPostgres), Object.keys(fromMongo));
});
