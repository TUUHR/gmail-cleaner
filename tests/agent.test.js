// בדיקה מקומית של הסוכן: Gmail מזויף + ג'מיני מזויף. לא נוגע בשום דואר אמיתי.
// הרצה: node tests/agent.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

// ---- Gmail מזויף ----
function makeThread(id, subj, inbox, unread) {
  const t = { id, subj, inbox, unread, labels: new Set(), trashed: false, starred: false };
  const msg = { getFrom: () => 'Shop <' + (t.from || 'ads@shop.com') + '>', getTo: () => 'me', getDate: () => new Date(2026, 10, 1),
    getPlainBody: () => 'body ' + subj, getAttachments: () => [], isStarred: () => t.starred, createDraftReply: (b) => ({ getId: () => 'd-' + id }) };
  msg._t = t;
  return Object.assign(t, {
    getId: () => id, getFirstMessageSubject: () => subj, getLastMessageDate: () => new Date(2026, 10, 1),
    isUnread: () => t.unread, isInTrash: () => t.trashed, isInInbox: () => t.inbox && !t.trashed, getLabels: () => [...t.labels].map(n => ({ getName: () => n })),
    getMessages: () => [msg], _msg: msg });
}
let threads, labels, lastQuery = '', triggers = [];
function reset() {
  threads = [makeThread('a1', 'מבצע 1', true, true), makeThread('a2', 'מבצע 2', true, false), makeThread('b1', 'חשבונית', true, false)];
  labels = {}; triggers = []; userProps.deleteProperty('RULES'); userProps.deleteProperty('MEM');
}
const byId = id => threads.find(t => t.id === id) || null;
function search(q, start, max) {
  lastQuery = q;
  let r = threads.filter(t => !t.trashed);
  if (/in:inbox/.test(q) && !/-in:inbox/.test(q)) r = r.filter(t => t.inbox);
  if (/-in:inbox/.test(q)) r = r.filter(t => !t.inbox);
  if (/מבצע/.test(q)) r = r.filter(t => /מבצע/.test(t.subj));
  (q.match(/-from:(\S+)/g) || []).forEach(x => { const s = x.slice(6); r = r.filter(t => !(t.from || 'ads@shop.com').endsWith(s)); });
  return r.slice(0, max);
}
const GmailApp = {
  search, getThreadById: byId,
  getMessagesForThreads: ts => ts.map(t => [t._msg]),
  moveThreadsToArchive: ts => ts.forEach(t => t.inbox = false),
  moveThreadsToInbox: ts => ts.forEach(t => t.inbox = true),
  moveThreadsToTrash: ts => ts.forEach(t => t.trashed = true),
  markThreadsRead: ts => ts.forEach(t => t.unread = false), markThreadsUnread: ts => ts.forEach(t => t.unread = true),
  starMessages: ms => ms.forEach(m => m._t.starred = true), unstarMessages: ms => ms.forEach(m => m._t.starred = false),
  getUserLabels: () => Object.keys(labels).map(n => ({ getName: () => n })),
  getUserLabelByName: n => labels[n] || null,
  createLabel: n => (labels[n] = { addToThreads: ts => ts.forEach(t => t.labels.add(n)), removeFromThreads: ts => ts.forEach(t => t.labels.delete(n)) }),
  createDraft: () => ({ getId: () => 'dn' }), getDraft: () => ({ deleteDraft: () => {} }),
};

// ---- CardService מזויף: כל קריאה מחזירה אובייקט שאפשר לשרשר, ושומר טקסטים ----
const seen = [];
function chain() {
  const h = { get: (o, k) => k === 'build' ? () => ({ card: true }) : (...a) => { a.forEach(x => typeof x === 'string' && seen.push(x)); return p; } };
  const p = new Proxy(function () {}, h); return p;
}
const CardService = new Proxy({}, { get: (o, k) => /^[A-Z]/.test(k) ? new Proxy({}, { get: (o2, k2) => k2 }) : () => chain() });

// ---- אחסון ----
function store() { const m = {}; return { getProperty: k => m[k] ?? null, setProperty: (k, v) => { m[k] = String(v); },
  deleteProperty: k => delete m[k], getKeys: () => Object.keys(m), getProperties: () => ({ ...m }) }; }
const userProps = store(); userProps.setProperty('GEMINI_KEY', 'test-key-1234567890abcdef');
const cache = store();

// ---- ג'מיני מזויף: מחזיר תשובות לפי תור ----
let geminiQueue = [], geminiBodies = [];
const FakeFetch = { fetch: (url, opt) => {
  geminiBodies.push(JSON.parse(opt.payload));
  const next = geminiQueue.shift();
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { role: 'model', parts: next } }] }) };
} };

const ctx = vm.createContext({
  console, JSON, Date, Math, Object, String, Number, Array, Error, RegExp, Boolean,
  GmailApp, CardService,
  PropertiesService: { getUserProperties: () => userProps },
  CacheService: { getUserCache: () => ({ get: k => cache.getProperty(k), put: (k, v) => cache.setProperty(k, v) }) },
  Utilities: { formatDate: d => '2026/12/08', sleep: () => {}, getUuid: () => 'abcdef12-xxxx' },
  ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
    newTrigger: fn => ({ timeBased: () => ({ everyHours: () => ({ create: () => triggers.push({ getHandlerFunction: () => fn }) }) }) }) },
  LockService: { getUserLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  Gmail: { Users: { Threads: { untrash: (u, id) => { byId(id).trashed = false; } } } },
});
ctx.globalThis = ctx; ctx.UrlFetchApp = FakeFetch;
const dir = path.join(__dirname, '..', 'addon');
for (const f of ['Code.js', 'Agent.js', 'Rules.js', 'Memory.js']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });

const ev = (inputs, params) => ({ commonEventObject: { parameters: params || {}, formInputs: Object.fromEntries(Object.entries(inputs || {}).map(([k, v]) => [k, { stringInputs: { value: v } }])) } });
let pass = 0; const test = (name, fn) => { reset(); fn(); pass++; console.log('✓ ' + name); };

test('פקודה ← חיפוש ← הצעת ארכיון ← תשובה: שום דבר לא זז לפני אישור', () => {
  geminiQueue = [
    [{ functionCall: { name: 'search_mail', args: { query: 'מבצע' } } }],
    [{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'פרסומות' } } }],
    [{ text: 'מצאתי 2 פרסומות והצעתי ארכיון.' }],
  ];
  ctx.doAgent(ev({ cmd: ['תעביר לארכיון פרסומות'] }));
  const st = JSON.parse(cache.getProperty('agent:abcdef12'));
  assert.strictEqual(st.plan.length, 1);
  assert.deepStrictEqual(st.plan[0].ids, ['a1', 'a2']);
  assert.ok(threads.every(t => t.inbox), 'לפני אישור הכול עדיין בדואר הנכנס');
  assert.ok(geminiBodies[1].contents.some(c => c.parts.some(p => p.functionResponse)), 'תוצאת הכלי נשלחה חזרה לג׳מיני');
  assert.ok(seen.includes('✅ בצע את המסומנים'));
});

test('אישור ← ביצוע ← יומן ← ביטול מחזיר בדיוק את מה שזז', () => {
  geminiQueue = [
    [{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'פרסומות' } } }],
    [{ text: 'הוצע.' }],
  ];
  byId('a2').inbox = false; // כבר בארכיון: לא אמור להיכנס לתוכנית ולא לחזור בביטול
  ctx.doAgent(ev({ cmd: ['ארכב פרסומות'] }));
  ctx.doExec(ev({ p: ['0'] }, { id: 'abcdef12' }));
  assert.strictEqual(byId('a1').inbox, false);
  const log = ctx.logList_();
  assert.strictEqual(log[0].ids, 'a1');
  ctx.doUndo(ev({}, { ids: log[0].key }));
  assert.strictEqual(byId('a1').inbox, true, 'בוטל: חזר לדואר הנכנס');
  assert.strictEqual(byId('a2').inbox, false, 'מה שהיה בארכיון קודם נשאר שם');
  assert.strictEqual(ctx.logList_()[0].undone, true);
});

test('אשפה: לא מסומנת מראש, ביטול מחזיר מהאשפה', () => {
  geminiQueue = [
    [{ functionCall: { name: 'propose_action', args: { action: 'trash', thread_ids: ['a1'], reason: 'ספאם' } } }],
    [{ text: 'הוצע.' }],
  ];
  seen.length = 0;
  ctx.doAgent(ev({ cmd: ['תמחק את a1'] }));
  assert.ok(seen.some(s => /לא מסומנת מראש/.test(s)));
  ctx.doExec(ev({ p: ['0'] }, { id: 'abcdef12' }));
  assert.strictEqual(byId('a1').trashed, true);
  ctx.doUndo(ev({}, { ids: ctx.logList_()[0].key }));
  assert.strictEqual(byId('a1').trashed, false);
});

test('תווית: נוצרת ומתווספת, ביטול מסיר', () => {
  geminiQueue = [
    [{ functionCall: { name: 'propose_action', args: { action: 'add_label', label: 'קניות', thread_ids: ['b1'], reason: 'קבלה' } } }],
    [{ text: 'הוצע.' }],
  ];
  ctx.doAgent(ev({ cmd: ['תייג'] }));
  ctx.doExec(ev({ p: ['0'] }, { id: 'abcdef12' }));
  assert.ok(byId('b1').labels.has('קניות'));
  ctx.doUndo(ev({}, { ids: ctx.logList_()[0].key }));
  assert.ok(!byId('b1').labels.has('קניות'));
});

test('הצעה בלי query ובלי מזהים נדחית, וג׳מיני מקבל שגיאה', () => {
  geminiQueue = [
    [{ functionCall: { name: 'propose_action', args: { action: 'archive', reason: 'x' } } }],
    [{ text: 'סליחה.' }],
  ];
  geminiBodies = [];
  ctx.doAgent(ev({ cmd: ['משהו'] }));
  const st = JSON.parse(cache.getProperty('agent:abcdef12'));
  assert.strictEqual(st.plan.length, 0);
  assert.match(JSON.stringify(geminiBodies[1].contents), /צריך query/);
});

test('היומן שומר רק 30 פעולות אחרונות', () => {
  for (let i = 0; i < 35; i++) ctx.logAdd_({ action: 'archive', ids: ['a1'], desc: 'x' + i });
  assert.strictEqual(ctx.logList_().length, 30);
});

test('כוכב לפי מזהים: מה שכבר היה מסומן לא נכנס, ולכן הביטול לא מוריד לו כוכב', () => {
  byId('a1').starred = true;
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'star', thread_ids: ['a1', 'a2'], reason: 'x' } } }], [{ text: 'ok' }]];
  ctx.doAgent(ev({ cmd: ['כוכב'] }));
  ctx.doExec(ev({ p: ['0'] }, { id: 'abcdef12' }));
  ctx.doUndo(ev({}, { ids: ctx.logList_()[0].key }));
  assert.strictEqual(byId('a1').starred, true);
  assert.strictEqual(byId('a2').starred, false);
});

test('תווית עם רווחים נכתבת בחיפוש עם מקפים', () => {
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'remove_label', label: 'חשבונות ואבטחה', query: 'מבצע', reason: 'x' } } }], [{ text: 'ok' }]];
  ctx.doAgent(ev({ cmd: ['הסר תווית'] }));
  assert.match(lastQuery, /label:חשבונות-ואבטחה/);
});

test('ג׳מיני נופל באמצע: התוכנית שכבר הוכנה נשמרת ומוצגת', () => {
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'x' } } }]];
  // השני נכשל: התור ריק, אז מחזירים 503 עד שנגמר הזמן
  const realFetch = ctx.FETCH_.fetch;
  let n = 0;
  ctx.FETCH_.fetch = (u, o) => (n++ === 0 ? realFetch(u, o) : { getResponseCode: () => 500, getContentText: () => 'busy' });
  try { ctx.doAgent(ev({ cmd: ['ארכב'] })); } finally { ctx.FETCH_.fetch = realFetch; }
  const st = JSON.parse(cache.getProperty('agent:abcdef12'));
  assert.strictEqual(st.plan.length, 1);
  assert.match(st.answer, /הפסיק באמצע/);
});

test('מצב גדול מדי מקוצר מתחת ל-100KB והתוכנית נשארת', () => {
  const big = 'x'.repeat(30000);
  const st = { id: 'big1', ask: 'a', plan: [{ kind: 'action', action: 'archive', ids: ['a1'], subjects: [], reason: '' }], steps: 3, model: 'm',
    contents: [1, 2, 3, 4].map(() => ({ role: 'user', parts: [{ functionResponse: { name: 'read_thread', response: { result: big } } }] })) };
  ctx.saveState_(st);
  const saved = cache.getProperty('agent:big1');
  assert.ok(saved.length < 100000);
  assert.strictEqual(JSON.parse(saved).plan.length, 1);
});

test('כפתור ארכיון מהיר: רק מה שבדואר הנכנס נרשם ונבטל', () => {
  byId('a2').inbox = false;
  ctx.doMove(ev({ t: ['a1', 'a2'] }, { how: 'archive', src: 'list' }));
  assert.strictEqual(ctx.logList_()[0].ids, 'a1');
  ctx.doUndo(ev({}, { ids: ctx.logList_()[0].key }));
  assert.strictEqual(byId('a2').inbox, false);
});

test('הודעת שגיאה מוצגת מוגנת (בלי HTML גולמי)', () => {
  seen.length = 0;
  ctx.errCard_('busy <b>');
  assert.ok(seen.includes('busy &lt;b&gt;'));
});

test('הסוכן שואל ← המשתמש עונה בתיבה ← השיחה ממשיכה עם ההקשר', () => {
  geminiQueue = [[{ text: 'מצאתי 2 מבצעים. לארכב?' }]];
  ctx.doAgent(ev({ cmd: ['מה יש ממבצעים'] }));
  assert.ok(seen.includes('תשובה או בקשה נוספת'), 'יש תיבה לענות');
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'ביקש' } } }], [{ text: 'הוצע.' }]];
  const before = geminiBodies.length;
  ctx.doAgent(ev({ reply: ['כן'] }, { id: 'abcdef12', reply: '1' }));
  const sent = geminiBodies[before].contents;
  assert.strictEqual(sent[0].parts[0].text, 'מה יש ממבצעים', 'השאלה הראשונה נשלחה שוב');
  assert.strictEqual(sent[sent.length - 1].parts[0].text, 'כן');
  assert.strictEqual(JSON.parse(cache.getProperty('agent:abcdef12')).plan.length, 1);
});

test('כלל: ג׳מיני מבקש אשפה ← נדחה; כלל תקין נשמר, מפעיל טריגר שעתי, ורץ רק על פעולה הפיכה', () => {
  geminiQueue = [[{ text: JSON.stringify({ query: 'מבצע', actions: [{ action: 'trash' }], explain: 'x' }) }]];
  ctx.doRuleDraft(ev({ rule: ['תמחק מבצעים'] }));
  assert.ok(!cache.getProperty('ruledraft'), 'אשפה לא נכנסת לכלל');
  geminiQueue = [[{ text: JSON.stringify({ query: 'מבצע', actions: [{ action: 'add_label', label: 'קניות' }, { action: 'archive' }], explain: 'x' }) }]];
  ctx.doRuleDraft(ev({ rule: ['מבצעים לתווית קניות וארכיון'] }));
  assert.ok(threads.every(t => t.inbox), 'הבדיקה לא מזיזה כלום');
  ctx.doRuleSave(ev({}, { applyAll: '' }));
  const rules = JSON.parse(userProps.getProperty('RULES'));
  assert.strictEqual(rules.length, 2);
  assert.strictEqual(triggers.length, 1);
  ctx.runRules();
  assert.ok(byId('a1').labels.has('קניות') && !byId('a1').inbox && byId('b1').inbox);
  assert.ok(ctx.logList_().length >= 2, 'כל פעולה של כלל נרשמת ביומן');
  ctx.doUndo(ev({}, { ids: ctx.logList_()[0].key }));
  assert.ok(byId('a1').inbox, 'אפשר לבטל פעולת רקע');
});

test('כלל כבוי לא רץ, וכשאין כלל פעיל הטריגר נמחק; כלל משובש עם אשפה לא רץ', () => {
  userProps.setProperty('RULES', JSON.stringify([{ id: 'r1', text: 't', query: 'מבצע', action: 'archive', label: '', on: true }, { id: 'r2', text: 'bad', query: 'מבצע', action: 'trash', label: '', on: true }]));
  ctx.doRuleToggle(ev({}, { id: 'r1' }));
  ctx.doRuleToggle(ev({}, { id: 'r2' }));
  assert.strictEqual(triggers.length, 0);
  ctx.runRules();
  assert.ok(threads.every(t => t.inbox && !t.trashed));
  ctx.doRuleToggle(ev({}, { id: 'r2' }));
  ctx.runRules();
  assert.ok(threads.every(t => !t.trashed), 'אשפה ברקע חסומה גם אם נשמרה בטעות');
});

test('הצגת מייל וחיפוש: הסוכן מציג את התוכן בכרטיס ונותן קישור לחיפוש ב-Gmail', () => {
  geminiQueue = [[{ functionCall: { name: 'show_thread', args: { id: 'b1' } } }, { functionCall: { name: 'show_search', args: { query: 'from:shop חשבונית' } } }], [{ text: 'הנה המייל.' }]];
  ctx.doAgent(ev({ cmd: ['תפתח לי את החשבונית'] }));
  assert.ok(seen.includes('body חשבונית'), 'תוכן המייל מוצג');
  assert.ok(seen.includes('https://mail.google.com/mail/u/0/#all/b1'));
  assert.ok(seen.includes('https://mail.google.com/mail/u/0/#search/' + encodeURIComponent('from:shop חשבונית')));
  assert.ok(threads.every(t => t.inbox), 'הצגה לא משנה כלום');
});

test('זיכרון: שולח מוגן לא נכנס להצעה (לא בחיפוש ולא לפי מזהים) וגם לא לכלל ברקע', () => {
  byId('a1').from = 'news@bank.co.il';
  geminiQueue = [[{ functionCall: { name: 'remember', args: { kind: 'protected', value: 'BANK.co.il' } } }], [{ text: 'נזכר.' }]];
  ctx.doAgent(ev({ cmd: ['אל תיגע אף פעם בבנק'] }));
  assert.deepStrictEqual(JSON.parse(userProps.getProperty('MEM')).protected, ['bank.co.il']);
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'x' } } },
    { functionCall: { name: 'propose_action', args: { action: 'mark_read', thread_ids: ['a1'], reason: 'y' } } }], [{ text: 'ok' }]];
  ctx.doAgent(ev({ cmd: ['ארכב מבצעים'] }));
  const st = JSON.parse(cache.getProperty('agent:abcdef12'));
  assert.deepStrictEqual(st.plan[0].ids, ['a2'], 'השיחה מהבנק לא בתוכנית');
  assert.strictEqual(st.plan.length, 1, 'הצעה לפי מזהים על שולח מוגן נדחית כי אין מה לשנות');
  userProps.setProperty('RULES', JSON.stringify([{ id: 'r1', text: 't', query: 'מבצע', action: 'archive', label: '', on: true }]));
  ctx.runRules();
  assert.ok(byId('a1').inbox && !byId('a2').inbox, 'הכלל ברקע דילג על הבנק');
});

test('זיכרון: אישור ודחייה נרשמים ונשלחים לג׳מיני בפעם הבאה', () => {
  geminiQueue = [[{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'פרסומות' } } },
    { functionCall: { name: 'propose_action', args: { action: 'star', thread_ids: ['b1'], reason: 'חשבונית חשובה' } } }], [{ text: 'ok' }]];
  ctx.doAgent(ev({ cmd: ['סדר'] }));
  ctx.doExec(ev({ p: ['0'] }, { id: 'abcdef12' }));
  const h = JSON.parse(userProps.getProperty('MEM')).history;
  assert.deepStrictEqual(h.map(x => x.ok), [true, false]);
  geminiQueue = [[{ text: 'שלום' }]];
  const n = geminiBodies.length;
  ctx.doAgent(ev({ cmd: ['מה נשמע'] }));
  const sys = geminiBodies[n].systemInstruction.parts[0].text;
  assert.match(sys, /אישר לאחרונה: .*ארכיון \(פרסומות\)/);
  assert.match(sys, /דחה לאחרונה.*כוכב \(חשבונית חשובה\)/);
});

test('קישור שג׳מיני כתב בתשובה הופך ללחיץ, והטקסט מוגן', () => {
  geminiQueue = [[{ text: '[לחיצה כאן](https://mail.google.com/mail/u/0/#search/from%3Aamazon) **שימו לב** <b>x</b> https://example.com/a' }]];
  seen.length = 0;
  ctx.doAgent(ev({ cmd: ['אמזון'] }));
  const html = seen.find(s => s.includes('href'));
  assert.ok(html.includes('<a href="https://mail.google.com/mail/u/0/#search/from%3Aamazon">לחיצה כאן</a>'), html);
  assert.ok(html.includes('<b>שימו לב</b>') && html.includes('&lt;b&gt;x'), 'הדגשה עובדת, HTML גולמי מוגן');
  assert.ok(html.includes('<a href="https://example.com/a">'), 'כתובת גלויה הופכת לקישור');
});

test('המודל הנעול עמוס באמצע: עוברים לגיבוי בלי חתימות המחשבה, והתוכנית ממשיכה', () => {
  const realFetch = ctx.FETCH_.fetch, urls = [], bodies = [];
  let n = 0;
  ctx.FETCH_.fetch = (u, o) => {
    urls.push(u); bodies.push(JSON.parse(o.payload)); n++;
    if (n === 1) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { role: 'model',
      parts: [{ functionCall: { name: 'propose_action', args: { action: 'archive', query: 'מבצע', reason: 'x' } }, thoughtSignature: 'SIG' }] } }] }) };
    if (/3\.1-flash-lite/.test(u)) return { getResponseCode: () => 503, getContentText: () => 'high demand' };
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'הוצע.' }] } }] }) };
  };
  try { ctx.doAgent(ev({ cmd: ['ארכב מבצעים'] })); } finally { ctx.FETCH_.fetch = realFetch; }
  const st = JSON.parse(cache.getProperty('agent:abcdef12'));
  assert.strictEqual(st.answer, 'הוצע.');
  assert.strictEqual(st.plan.length, 1);
  assert.strictEqual(st.model, 'gemini-flash-lite-latest');
  const last = bodies[bodies.length - 1];
  assert.ok(!JSON.stringify(last.contents).includes('SIG'), 'החתימה הוסרה לפני המעבר');
});

console.log(`\nRan ${pass} tests OK`);
