import axios from 'axios';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001';
export const apiBase = API_BASE;

export const api = axios.create({
  baseURL: `${API_BASE}/api`,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('adminToken');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const blogApi = {
  getAll: (params?: Record<string, unknown>) => api.get('/blogs', { params }),
  getById: (id: string) => api.get(`/blogs/${id}`),
  getByIdAdmin: (id: string) => api.get(`/blogs/admin/${id}`),
  getCategories: () => api.get('/blogs/categories/all'),
  create: (data: FormData) => api.post('/blogs', data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  update: (id: string, data: FormData) => api.put(`/blogs/${id}`, data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  delete: (id: string) => api.delete(`/blogs/${id}`),
};

export const portfolioApi = {
  getAll: () => api.get('/portfolio'),
  getById: (id: string) => api.get(`/portfolio/${id}`),
  getPublic: () => api.get('/portfolio/public'),
  getPublicById: (id: string) => api.get(`/portfolio/public/${id}`),
  create: (data: FormData) => api.post('/portfolio', data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  update: (id: string, data: FormData) => api.put(`/portfolio/${id}`, data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  delete: (id: string) => api.delete(`/portfolio/${id}`),
  updateOrder: (id: string, order: number) => api.patch(`/portfolio/${id}/order`, { order }),
  getSettings: () => api.get('/portfolio/settings'),
  updateSettings: (isVisible: boolean) => api.put('/portfolio/settings', { isVisible }),
};

export const pricingApi = {
  getAll: () => api.get('/pricing'),
  getById: (id: string) => api.get(`/pricing/${id}`),
  getPublic: () => api.get('/pricing/public'),
  create: (data: Record<string, unknown>) => api.post('/pricing', data),
  update: (id: string, data: Record<string, unknown>) => api.put(`/pricing/${id}`, data),
  delete: (id: string) => api.delete(`/pricing/${id}`),
  getSettings: () => api.get('/pricing/settings'),
  updateSettings: (isVisible: boolean) => api.put('/pricing/settings', { isVisible }),
};

export const linkedinApi = {
  getAll: (status?: string) => api.get('/linkedin', { params: status ? { status } : undefined }),
  getById: (id: string) => api.get(`/linkedin/${id}`),
  create: (data: Record<string, unknown>) => api.post('/linkedin', data),
  update: (id: string, data: Record<string, unknown>) => api.put(`/linkedin/${id}`, data),
  updateStatus: (id: string, status: 'active' | 'won' | 'lost') => api.put(`/linkedin/${id}/status`, { status }),
  delete: (id: string) => api.delete(`/linkedin/${id}`),
  addMessage: (id: string, role: 'me' | 'them', content: string) => api.post(`/linkedin/${id}/messages`, { role, content }),
  generateReply: (id: string) => api.post(`/linkedin/${id}/generate-reply`),
  generateFollowUp: (id: string) => api.post(`/linkedin/${id}/generate-followup`),
};

export const contactApi = {
  send: (data: Record<string, unknown>) => api.post('/contact/send', data),
  getAll: () => api.get('/contact/all'),
  reply: (data: Record<string, unknown>) => api.post('/contact/reply', data),
  updateLeadStatus: (id: string, leadStatus: string) => api.put(`/contact/${id}/lead-status`, { leadStatus }),
  toggleFollowUp: (id: string, followUpEnabled: boolean) => api.put(`/contact/${id}/follow-up`, { followUpEnabled }),
  toggleDealClosed: (id: string, dealClosed: boolean) => api.put(`/contact/${id}/deal-closed`, { dealClosed }),
};

export const notificationApi = {
  getAll: (limit?: number) => api.get('/notifications', { params: { limit } }),
  markRead: (id: string) => api.put(`/notifications/${id}/read`),
  markAllRead: () => api.put('/notifications/read-all'),
};

export const followUpApi = {
  getTemplates: () => api.get('/followups/templates'),
  saveTemplate: (data: Record<string, unknown>) => api.post('/followups/templates', data),
  deleteTemplate: (id: string) => api.delete(`/followups/templates/${id}`),
  getLogs: (contactId?: string) => api.get('/followups/logs', { params: contactId ? { contactId } : {} }),
  runNow: () => api.post('/followups/run-now'),
  getReminders: () => api.get('/followups/reminders'),
};

export const mailboxApi = {
  status: () => api.get('/mailbox/status'),
  check: () => api.post('/mailbox/check'),
  getFolderCounts: () => api.get('/mailbox/folders'),
  getFolderMessages: (folder: string, params?: Record<string, unknown>) => api.get(`/mailbox/folders/${folder}`, { params }),
  getMessage: (id: string) => api.get(`/mailbox/message/${id}`),
  moveMessage: (id: string, folder: string) => api.put(`/mailbox/message/${id}/move`, { folder }),
  deleteMessage: (id: string) => api.delete(`/mailbox/message/${id}`),
  reply: (id: string, body: string) => api.post(`/mailbox/message/${id}/reply`, { body }),
};

export const chatApi = {
  start: (username: string) => api.post('/chat/start', { username }),
  send: (chatId: string, userMessage: string) => api.post('/chat/send', { chatId, userMessage }),
  getHistory: (chatId: string) => api.get(`/chat/${chatId}`),
  getAll: (params?: Record<string, unknown>) => api.get('/chat/all-users', { params }),
};

export const adminApi = {
  login: (email: string, password: string, rememberMe?: boolean) => api.post('/admin/login', { email, password, rememberMe }),
  getProfile: () => api.get('/admin/profile'),
  updateProfile: (data: Record<string, unknown>) => api.put('/admin/profile', data),
  getStats: () => api.get('/admin/stats'),
  getBusinessOverview: () => api.get('/admin/business-overview'),
  getTeam: () => api.get('/admin/team'),
  createTeamMember: (data: Record<string, unknown>) => api.post('/admin/team', data),
  updateTeamMember: (id: string, data: Record<string, unknown>) => api.put(`/admin/team/${id}`, data),
  deleteTeamMember: (id: string) => api.delete(`/admin/team/${id}`),
};

export const commentApi = {
  getAll: (blogId: string) => api.get(`/comments/${blogId}/comments`),
  add: (blogId: string, data: Record<string, unknown>) => api.post(`/comments/${blogId}/comments`, data),
  like: (commentId: string) => api.put(`/comments/${commentId}/like`),
  delete: (commentId: string) => api.delete(`/comments/${commentId}`),
};

export const partnershipApi = {
  submit: (data: Record<string, unknown>) => api.post('/partnership/submit', data),
  getAll: (params?: Record<string, unknown>) => api.get('/partnership/applications', { params }),
  updateStatus: (id: string, data: Record<string, unknown>) => api.put(`/partnership/applications/${id}/status`, data),
};

export const projectApi = {
  getAll: () => api.get('/projects'),
  getById: (id: string) => api.get(`/projects/${id}`),
  getByContact: (contactId: string) => api.get(`/projects/by-contact/${contactId}`),
  create: (data: Record<string, unknown>) => api.post('/projects', data),
  update: (id: string, data: Record<string, unknown>) => api.put(`/projects/${id}`, data),
  delete: (id: string) => api.delete(`/projects/${id}`),
};

export const leadFinderApi = {
  search: (keyword: string, location: string) => api.post('/lead-finder/search', { keyword, location }),
  import: (data: Record<string, unknown>) => api.post('/lead-finder/import', data),
  getProspects: () => api.get('/lead-finder/prospects'),
};

export const linkedinDmApi = {
  state: () => api.get('/linkedin-dms'),
  saveSettings: (data: Record<string, unknown>) => api.put('/linkedin-dms/settings', data),
  connect: () => api.post('/linkedin-dms/connect'),
  findAccount: () => api.post('/linkedin-dms/account'),
  check: () => api.post('/linkedin-dms/check'),
  sendNow: (id: number) => api.post(`/linkedin-dms/replies/${id}/send`),
  edit: (id: number, text: string) => api.put(`/linkedin-dms/replies/${id}`, { text }),
  hold: (id: number) => api.post(`/linkedin-dms/replies/${id}/hold`),
  skip: (id: number) => api.post(`/linkedin-dms/replies/${id}/skip`),
  redraft: (id: number) => api.post(`/linkedin-dms/replies/${id}/redraft`),
  setChat: (chatId: string, data: { paused?: boolean; stage?: string }) => api.put(`/linkedin-dms/chats/${encodeURIComponent(chatId)}`, data),
};

export const growthApi = {
  overview: () => api.get('/growth'),
  saveWeek: (start: string, data: Record<string, number | string>) => api.put(`/growth/weeks/${start}`, data),
  saveTargets: (data: Record<string, number>) => api.put('/growth/targets', data),
  saveChecks: (checks: string[]) => api.put('/growth/checks', { checks }),
  restart: () => api.post('/growth/restart'),
};

export const closingApi = {
  overview: () => api.get('/closing'),
  saveSettings: (data: { isOn?: boolean; pilotPlan?: string; pilotDays?: number }) => api.put('/closing/settings', data),
  newToken: () => api.post('/closing/token'),
  savePayLinks: (links: Record<string, string>) => api.put('/closing/paylinks', links),
  startPilot: (id: number, plan?: string) => api.post(`/closing/deals/${id}/pilot`, { plan }),
  markPaid: (id: number, data: { amount: number; currency: string; plan?: string }) => api.post(`/closing/deals/${id}/paid`, data),
  setStage: (id: number, stage: 'lost' | 'demo') => api.put(`/closing/deals/${id}/stage`, { stage }),
  saveOutreach: (data: Record<string, unknown>) => api.put('/closing/outreach', data),
  setAll: (on: boolean) => api.put('/closing/auto', { on }),
};

export const hiringApi = {
  overview: () => api.get('/hiring'),
  saveSettings: (data: { addresses?: string; mailboxUser?: string; mailboxPass?: string; forgetLogin?: boolean }) => api.put('/hiring/settings', data),
  check: () => api.post('/hiring/check'),
  applicants: (jobId: number) => api.get(`/hiring/jobs/${jobId}/applicants`),
  addJob: (data: { title: string; description: string; since?: string }) => api.post('/hiring/jobs', data),
  saveJob: (id: number, data: { title?: string; description?: string; open?: boolean; since?: string }) => api.put(`/hiring/jobs/${id}`, data),
  update: (id: number, data: { status?: string; notes?: string }) => api.put(`/hiring/applicants/${id}`, data),
  rankAgain: (id: number) => api.post(`/hiring/applicants/${id}/rank`),
  file: (id: number) => api.get(`/hiring/files/${id}`, { responseType: 'blob' }),
};

export const companyFinderApi = {
  getOptions: () => api.get('/companies/options'),
  saveKey: (source: string, key: string) => api.put(`/companies/keys/${source}`, { key }),
  removeKey: (source: string) => api.delete(`/companies/keys/${source}`),
  startSearch: (data: Record<string, unknown>) => api.post('/companies/searches', data),
  getSearch: (id: string) => api.get(`/companies/searches/${id}`),
  list: (params: Record<string, unknown>) => api.get('/companies', { params }),
  setPutAside: (id: string, putAside: boolean) => api.put(`/companies/${id}/put-aside`, { putAside }),
  remove: (id: string) => api.delete(`/companies/${id}`),
  getSettings: () => api.get('/companies/settings'),
  saveSettings: (data: Record<string, unknown>) => api.put('/companies/settings', data),
  preview: (id: string, kind: 'first' | 'followup' = 'first') => api.get(`/companies/${id}/preview`, { params: { kind } }),
  sendTest: (id: string, kind: 'first' | 'followup' = 'first') => api.post(`/companies/${id}/test`, { kind }),
  send: (data: { ids: string[]; mode: 'now' | 'at' | 'best'; at?: string; followUp: boolean }) => api.post('/companies/send', data),
  cancelSend: (ids: string[]) => api.post('/companies/cancel', { ids }),
  listEmailed: (params: Record<string, unknown>) => api.get('/companies/emailed', { params }),
  setResult: (id: string, result: string) => api.put(`/companies/${id}/result`, { result }),
  deals: () => api.get('/companies/deals'),
  hotContacts: () => api.get('/companies/deals/hot'),
  contactDone: (source: 'company' | 'linkedin', id: string) => api.post('/companies/deals/contacted', { source, id }),
  saveDealSettings: (data: Record<string, unknown>) => api.put('/companies/deals/settings', data),
  sendAnswer: (id: number, data: { to?: string; subject?: string; body?: string }) => api.post(`/companies/deals/answers/${id}/send`, data),
  skipAnswer: (id: number) => api.post(`/companies/deals/answers/${id}/skip`),
  holdAnswer: (id: number) => api.post(`/companies/deals/answers/${id}/hold`),
  redraftAnswer: (id: number) => api.post(`/companies/deals/answers/${id}/redraft`),
  callNow: (companyId: number) => api.post(`/companies/deals/companies/${companyId}/call`),
  retryFollowUp: (id: string) => api.post(`/companies/${id}/retry-follow-up`),
  setAutopilot: (on: boolean) => api.put('/companies/autopilot', { on }),
  addPlace: (data: Record<string, unknown>) => api.post('/companies/autopilot/places', data),
  removePlace: (placeId: string) => api.delete(`/companies/autopilot/places/${placeId}`),
  searchPlaceAgain: (placeId: string) => api.post(`/companies/autopilot/places/${placeId}/search-again`),
  getCounts: () => api.get('/companies/counts'),
  mail: (id: string) => api.get(`/companies/${id}/mail`),
  sendMail: (id: string, data: { to: string; subject: string; body: string }) => api.post(`/companies/${id}/mail`, data),
  geo: (params: { country?: string; state?: string }) => api.get('/companies/geo', { params }),
  edit: (id: string, data: { name: string; email: string; phone: string; whatsapp: string }) => api.put(`/companies/${id}`, data),
  readAgain: (id: string) => api.post(`/companies/${id}/read-again`),
  setWhatsappSent: (id: string, sent: boolean) => api.put(`/companies/${id}/whatsapp-sent`, { sent }),
  addByHand: (data: { website: string; country: string; email: string; name: string }) => api.post('/companies/add', data),
  clearNotEmailed: () => api.post('/companies/clear'),
  sendNext: (count: number, followUp: boolean) => api.post('/companies/send-next', { count, followUp }),
};

export const callAgentApi = {
  state: () => api.get('/calls'),
  saveKeys: (data: { key?: string; number?: string; telnyxKey?: string; telnyxNumber?: string; line?: 'auto' | 'telnyx' | 'retell' }) => api.put('/calls/keys', data),
  setSwitch: (on: boolean, until?: string) => api.put('/calls/switch', { on, until }),
  saveOptions: (data: Record<string, unknown>) => api.put('/calls/options', data),
  setup: () => api.post('/calls/setup'),
  test: (phone: string, companyId?: string, line?: 'telnyx' | 'retell') => api.post('/calls/test', { phone, companyId, line }),
  companies: (q: string) => api.get('/calls/companies', { params: { q } }),
  call: (companyId: string, when: 'now' | 'best') => api.post('/calls/call', { companyId, when }),
  cancel: (id: string) => api.post(`/calls/${id}/cancel`),
  sendInfo: (id: string) => api.post(`/calls/${id}/info`),
  sendDemo: (id: string) => api.post(`/calls/${id}/demo`, undefined, { timeout: 200000 }),
  demoPreview: (id: string) => api.get(`/calls/${id}/demo`),
  approveDemo: (id: string) => api.post(`/calls/${id}/demo/approve`),
  approveAllDemos: () => api.post('/calls/demos/approve-all'),
  newDemo: (data: { company: string; email: string; website?: string; contactName?: string; country?: string; city?: string; kind?: string; prompt?: string }) => api.post('/calls/demos/new', data),
  holdDemo: (id: string) => api.post(`/calls/${id}/demo/hold`),
  demoTraining: (id: string) => api.get(`/calls/${id}/demo/train`),
  saveDemoTraining: (id: string, brief: string) => api.put(`/calls/${id}/demo/train`, { brief }),
  openDemo: (id: string) => api.post(`/calls/${id}/demo/open`),
  saveEngine: (data: { chatKey?: string; voicePublicKey?: string; auto?: boolean }) => api.put('/calls/engine', data),
  setUpEngineVoice: () => api.post('/calls/engine/voice', undefined, { timeout: 200000 }),
  saveCrm: (data: { url?: string; key?: string }) => api.put('/calls/crm', data),
  list: (params: Record<string, unknown>) => api.get('/calls/list', { params }),
  publicNumber: () => api.get('/calls/number'),
};

export const phoneDemoApi = {
  list: () => api.get('/phone-demos'),
  save: (id: number, data: Record<string, unknown>) => api.put(`/phone-demos/${id}`, data),
  setup: (id: number) => api.post(`/phone-demos/${id}/setup`, undefined, { timeout: 120000 }),
  redoSamples: (id: number) => api.post(`/phone-demos/${id}/samples`),
  numbers: (area: string) => api.get('/phone-demos/numbers', { params: { area } }),
  buy: (id: number, number: string) => api.post(`/phone-demos/${id}/buy`, { number }, { timeout: 120000 }),
  recording: (callId: number) => api.get(`/phone-demos/calls/${callId}/recording`, { responseType: 'blob' }),
  file: (id: number, kind: string) => api.get(`/phone-demos/${id}/files/${kind}`, { responseType: 'blob' }),
  publicView: (token: string) => api.get(`/phone-demo/public/${token}`),
};

export const pageContentApi = {
  getPublic: (page: string) => api.get(`/page-content/public/${page}`),
  getAll: () => api.get('/page-content'),
  getByPage: (page: string) => api.get(`/page-content/${page}`),
  update: (page: string, fields: Record<string, string>) => api.put(`/page-content/${page}`, { fields }),
};

export const analyticsApi = {
  track: (data: Record<string, unknown>) => api.post('/analytics/track', data),
  getSummary: (range: string) => api.get('/analytics/summary', { params: { range } }),
};

export const getImageUrl = (path: string): string => {
  if (!path) return '/images/placeholder.jpg';
  if (path.startsWith('http')) return path;
  return `${API_BASE}${path}`;
};
