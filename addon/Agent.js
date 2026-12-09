// ===== הסוכן: פקודה חופשית ← ג'מיני בוחר כלים ← כרטיס אישור ← ביצוע ← יומן עם ביטול =====
// כלי קריאה (חיפוש, קריאה, תוויות) רצים מיד. כלי שינוי רק "מציעים": הם נאספים לתוכנית
// ומתבצעים רק אחרי לחיצה על "בצע". אין כלי שליחה ואין מחיקה לצמיתות.

// מדידה 08/12: flash-latest עמוס ואיטי וגרם לחריגה מ-30 השניות; 3.1-flash-lite עונה בפחות משנייה
var AGENT_MODELS = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
var AGENT_STEPS = 8;      // כמה סבבי כלים לכל היותר בבקשה אחת
var MAX_IDS = 400;        // כמה שיחות לכל פעולה (מגבלת אחסון היומן)

var ACTIONS_ = {
  archive:      { he: '📦 ארכיון',           q: ' in:inbox',     undo: 'move_to_inbox' },
  trash:        { he: '🗑 אשפה',              q: '',              undo: 'untrash' },
  move_to_inbox:{ he: '📥 חזרה לדואר הנכנס', q: ' -in:inbox',    undo: 'archive' },
  mark_read:    { he: '✉️ סימון כנקרא',       q: ' is:unread',    undo: 'mark_unread' },
  mark_unread:  { he: '📩 סימון כלא נקרא',    q: ' is:read',      undo: 'mark_read' },
  star:         { he: '⭐ כוכב',              q: ' -is:starred',  undo: 'unstar' },
  unstar:       { he: '☆ הסרת כוכב',          q: ' is:starred',   undo: 'star' },
  add_label:    { he: '🏷 הוספת תווית',       q: '',              undo: 'remove_label' },
  remove_label: { he: '🏷 הסרת תווית',        q: '',              undo: 'add_label' }
};

var AGENT_TOOLS_ = [{ functionDeclarations: [
  { name: 'search_mail', description: 'חיפוש שיחות ב-Gmail בתחביר החיפוש של Gmail. מחזיר מזהים, שולח, נושא, תאריך ותוויות.',
    parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' }, max: { type: 'INTEGER', description: 'עד 50, ברירת מחדל 20' } }, required: ['query'] } },
  { name: 'read_thread', description: 'קריאת שיחה מלאה לפי מזהה (טקסט מקוצר של כל הודעה).',
    parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
  { name: 'show_thread', description: 'הצגת מייל/שיחה למשתמש בכרטיס התשובה (נושא, שולח, תאריך ותוכן מלא) עם כפתור לפתוח אותו ב-Gmail. ' +
      'להשתמש כשהמשתמש מבקש לפתוח, להראות, להציג או לקרוא לו מייל. אפשר עד 3.',
    parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] } },
  { name: 'show_search', description: 'כפתור שפותח את תוצאות החיפוש בתיבת החיפוש של Gmail עצמו. להשתמש כשהמשתמש מבקש לחפש, להציג או לסנן מיילים, בנוסף ל-search_mail.',
    parameters: { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'תחביר החיפוש של Gmail' } }, required: ['query'] } },
  { name: 'remember', description: 'שמירה בזיכרון הקבוע כשהמשתמש מבקש לזכור משהו. kind=protected לשולח שאסור לגעת בו (כתובת או דומיין), kind=note להעדפה או עובדה.',
    parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['protected', 'note'] }, value: { type: 'STRING' } }, required: ['kind', 'value'] } },
  { name: 'list_labels', description: 'רשימת התוויות של המשתמש.', parameters: { type: 'OBJECT', properties: {} } },
  { name: 'propose_action', description: 'הצעת פעולה על שיחות. לא מתבצע עכשיו: נכנס לתוכנית שהמשתמש יאשר. ' +
      'לתת query (תחביר Gmail) או thread_ids. archive מעדיפים על trash. label חובה ב-add_label/remove_label.',
    parameters: { type: 'OBJECT', properties: {
      action: { type: 'STRING', enum: Object.keys(ACTIONS_) },
      query: { type: 'STRING' }, thread_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      label: { type: 'STRING' }, reason: { type: 'STRING', description: 'משפט קצר בעברית למה' } }, required: ['action', 'reason'] } },
  { name: 'propose_draft', description: 'הצעת טיוטה (לא נשלחת). mode=reply עם thread_id, או mode=new עם to ו-subject.',
    parameters: { type: 'OBJECT', properties: {
      mode: { type: 'STRING', enum: ['reply', 'new'] }, thread_id: { type: 'STRING' }, to: { type: 'STRING' },
      subject: { type: 'STRING' }, body: { type: 'STRING' } }, required: ['mode', 'body'] } }
] }];

function agentSystem_() {
  return 'אתה סוכן שמנהל את תיבת ה-Gmail של המשתמש. היום ' + Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy/MM/dd') + '.\n' +
    'כלי שינוי (propose_*) רק מציעים; המשתמש יאשר בכרטיס. אין לך דרך לשלוח מייל או למחוק לצמיתות, ואל תטען שעשית משהו.\n' +
    'כללים: העדף ארכיון על אשפה. לעולם אל תציע אשפה למיילים אישיים, חשבוניות, קבלות, בנק, אבטחה או עבודה, אלא אם המשתמש ביקש במפורש. ' +
    'כשהבקשה רחבה (למשל "כל הפרסומות") השתמש ב-query ולא ברשימת מזהים. בדוק בחיפוש לפני שאתה מציע.\n' +
    'כשהמשתמש מבקש לפתוח, להראות או לקרוא מייל: מצא אותו ב-search_mail והפעל show_thread, בלי לשאול אם להציג. ' +
    'כשהוא מבקש לחפש או להציג מיילים: הפעל גם show_search כדי שיוכל לראות אותם בחיפוש של Gmail. אל תכתוב קישורים בתשובה, הכפתור מופיע לבד.\n' +
    'כשהמשתמש אומר "תזכור", "אל תיגע אף פעם ב..." או "תמיד..." השתמש ב-remember.\n' +
    'בסוף, ענה בעברית בקצרה מה מצאת ומה הצעת. אם המשתמש רק שאל שאלה, ענה בלי להציע פעולות.' + memText_();
}

// ---------- קריאה לג'מיני עם כלים ----------
function stripSignatures_(contents) {
  contents.forEach(function (c) { (c.parts || []).forEach(function (p) { delete p.thoughtSignature; }); });
}
function agentCall_(state) {
  var models = state.model ? [state.model] : AGENT_MODELS;
  var body = { systemInstruction: { parts: [{ text: agentSystem_() }] }, contents: state.contents, tools: AGENT_TOOLS_ };
  // הזמן שנשאר עד 22 שניות מתחילת הלחיצה (לגוגל יש 30, וצריך זמן גם לבניית הכרטיס)
  var left = 22000 - (Date.now() - TM_.t0);
  if (left < 3000) throw new Error('נגמר הזמן');
  var out;
  try { out = geminiRaw_(body, models, false, Math.min(state.model ? 6000 : 10000, left)); }
  catch (e) {
    // המודל הנעול עמוס (503 וכו'): עוברים למודל גיבוי. חתימות המחשבה שייכות למודל הקודם, ולכן מסירים אותן.
    var rest = AGENT_MODELS.filter(function (m) { return m !== state.model && !/^gemini-3/.test(m); });
    left = 22000 - (Date.now() - TM_.t0);
    if (!state.model || !rest.length || /מפתח/.test(e.message) || left < 3000) throw e;
    stripSignatures_(state.contents);
    out = geminiRaw_(body, rest, false, Math.min(8000, left));
  }
  state.model = out.model; // אחרי התשובה הראשונה נשארים עם אותו מודל (חתימות המחשבה שלו)
  return out.json.candidates && out.json.candidates[0] && out.json.candidates[0].content || { role: 'model', parts: [] };
}

// ---------- כלי קריאה ----------
function toolSearch_(a) {
  var max = Math.min(Math.max(+a.max || 20, 1), 50);
  var threads = GmailApp.search(String(a.query || ''), 0, max);
  var msgs = threads.length ? GmailApp.getMessagesForThreads(threads) : [];
  return { count: threads.length, more: threads.length === max, threads: threads.map(function (t, i) {
    return { id: t.getId(), from: msgs[i][0].getFrom(), subject: cut_(t.getFirstMessageSubject(), 90),
      date: Utilities.formatDate(t.getLastMessageDate(), 'Asia/Jerusalem', 'yyyy/MM/dd'), unread: t.isUnread(),
      inbox: t.isInInbox(), labels: t.getLabels().map(function (l) { return l.getName(); }) };
  }) };
}
function toolShow_(a, state) {
  var t = GmailApp.getThreadById(String(a.id || ''));
  if (!t) return { error: 'לא נמצאה שיחה' };
  state.shows = (state.shows || []).filter(function (x) { return x !== t.getId(); }).concat(t.getId()).slice(-3);
  return { ok: 'המייל יוצג למשתמש', subject: t.getFirstMessageSubject() };
}
function gmailUrl_(hash) { return 'https://mail.google.com/mail/u/0/#' + hash; }

// קטע בכרטיס שמציג שיחה שלמה (חמש ההודעות האחרונות) וכפתור לפתוח אותה ב-Gmail
function showSection_(id) {
  var t = GmailApp.getThreadById(id);
  if (!t) return null;
  var sec = CardService.newCardSection().setHeader('📧 ' + esc_(cut_(t.getFirstMessageSubject() || '(בלי נושא)', 80)));
  t.getMessages().slice(-5).forEach(function (m) {
    var att = m.getAttachments().map(function (x) { return x.getName(); });
    sec.addWidget(CardService.newDecoratedText()
      .setTopLabel(senderName_(m.getFrom()) + ' · ' + Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'dd/MM/yyyy HH:mm'))
      .setText(esc_(cut_(m.getPlainBody().replace(/\n{3,}/g, '\n\n').trim(), 2500)).replace(/\n/g, '<br>') +
        (att.length ? '<br><font color="#5f6368">📎 ' + esc_(att.join(', ')) + '</font>' : '')).setWrapText(true));
  });
  sec.addWidget(CardService.newTextButton().setText('📬 פתח ב-Gmail').setOpenLink(CardService.newOpenLink().setUrl(gmailUrl_('all/' + id))));
  return sec;
}

function toolRead_(a) {
  var t = GmailApp.getThreadById(String(a.id || ''));
  if (!t) return { error: 'לא נמצאה שיחה' };
  return { subject: t.getFirstMessageSubject(), messages: t.getMessages().slice(-5).map(function (m) {
    return { from: m.getFrom(), to: m.getTo(), date: Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'yyyy/MM/dd HH:mm'),
      attachments: m.getAttachments().map(function (x) { return x.getName(); }), body: cut_(m.getPlainBody().replace(/\s+/g, ' '), 1500) };
  }) };
}
function toolLabels_() { return { labels: GmailApp.getUserLabels().map(function (l) { return l.getName(); }) }; }

// ---------- הצעות: נפתרות לרשימת מזהים עכשיו, מתבצעות רק אחרי אישור ----------
// Gmail כותב בחיפוש תוויות עם רווחים או לוכסנים במקפים: label:my-label, label:parent-child
function labelQ_(name) { return 'label:' + String(name).replace(/"/g, '').trim().replace(/[\s\/]+/g, '-'); }

// תוספת לחיפוש שמשאירה רק שיחות שהפעולה באמת תשנה (כדי שהביטול יחזיר בדיוק אותן)
function actionFilter_(action, label) {
  if (action === 'add_label') return ' -' + labelQ_(label);
  if (action === 'remove_label') return ' ' + labelQ_(label);
  return ACTIONS_[action].q;
}

function resolveIds_(a) {
  var extra = actionFilter_(a.action, a.label) + protectedQ_(a.action);
  if (a.query) {
    var ts = GmailApp.search('(' + a.query + ')' + extra, 0, MAX_IDS);
    return { ids: ts.map(function (t) { return t.getId(); }), subjects: ts.slice(0, 3).map(function (t) { return t.getFirstMessageSubject(); }), capped: ts.length === MAX_IDS };
  }
  // רשימת מזהים: מסננים רק את מה שבאמת ישתנה, כדי שהביטול יחזיר בדיוק את מה שזז
  var keep = [], subjects = [];
  (a.thread_ids || []).slice(0, MAX_IDS).forEach(function (id) {
    var t = GmailApp.getThreadById(String(id)); if (!t) return;
    if (t.isInTrash() && a.action !== 'move_to_inbox') return;
    if (isProtected_(t, a.action)) return; // שולח מוגן מהזיכרון
    var inbox = t.isInInbox(), unread = t.isUnread(), ok = true;
    switch (a.action) {
      case 'archive': ok = inbox; break;
      case 'move_to_inbox': ok = !inbox; break;
      case 'mark_read': ok = unread; break;
      case 'mark_unread': ok = !unread; break;
      case 'star': case 'unstar': var st = t.getMessages().pop().isStarred(); ok = a.action === 'star' ? !st : st; break;
      case 'add_label': case 'remove_label':
        var has = t.getLabels().some(function (l) { return l.getName() === a.label; }); ok = a.action === 'add_label' ? !has : has; break;
    }
    if (!ok) return;
    keep.push(t.getId()); if (subjects.length < 3) subjects.push(t.getFirstMessageSubject());
  });
  return { ids: keep, subjects: subjects, capped: false };
}

function toolPropose_(a, state) {
  if (!ACTIONS_[a.action]) return { error: 'פעולה לא מוכרת' };
  if (/label/.test(a.action) && !a.label) return { error: 'חסרה תווית' };
  if (!a.query && !(a.thread_ids || []).length) return { error: 'צריך query או thread_ids' };
  var r = resolveIds_(a);
  if (!r.ids.length) return { queued: false, count: 0, note: 'אין שיחות שישתנו' };
  state.plan.push({ kind: 'action', action: a.action, label: a.label || '', reason: a.reason || '', ids: r.ids, subjects: r.subjects, capped: r.capped, query: a.query || '' });
  return { queued: true, count: r.ids.length, capped: r.capped };
}
function toolDraft_(a, state) {
  if (a.mode === 'reply' && !GmailApp.getThreadById(String(a.thread_id || ''))) return { error: 'לא נמצאה שיחה' };
  if (a.mode === 'new' && !a.to) return { error: 'חסר נמען' };
  state.plan.push({ kind: 'draft', mode: a.mode, thread_id: a.thread_id || '', to: a.to || '', subject: a.subject || '', body: a.body || '' });
  return { queued: true };
}

function runTool_(fc, state) {
  var a = fc.args || {};
  try {
    switch (fc.name) {
      case 'search_mail': return toolSearch_(a);
      case 'read_thread': return toolRead_(a);
      case 'list_labels': return toolLabels_();
      case 'remember': return toolRemember_(a);
      case 'show_thread': return toolShow_(a, state);
      case 'show_search': state.searchQ = String(a.query || '').trim(); return state.searchQ ? { ok: 'הכפתור יוצג למשתמש' } : { error: 'חסר query' };
      case 'propose_action': return toolPropose_(a, state);
      case 'propose_draft': return toolDraft_(a, state);
    }
    return { error: 'כלי לא מוכר' };
  } catch (e) { return { error: e.message }; }
}

// ---------- הלולאה ----------
function agentLoop_(state) {
  while (state.steps < AGENT_STEPS) {
    if (Date.now() - TM_.t0 > 14000) return false; // לא מספיקים בזמן הזה: נעצרים ומציעים "המשך"
    state.steps++;
    var content;
    try { content = agentCall_(state); }
    catch (e) {
      if (/נגמר הזמן/.test(e.message)) { state.steps--; return false; }
      if (!state.plan.length) throw e;
      state.answer = 'ג׳מיני הפסיק באמצע (' + e.message + '). זה מה שהספיק להכין:';
      return true;
    }
    state.contents.push(content);
    var calls = (content.parts || []).filter(function (p) { return p.functionCall; });
    if (!calls.length) {
      state.answer = (content.parts || []).map(function (p) { return p.text || ''; }).join('').trim();
      return true;
    }
    var responses = calls.map(function (p) {
      var r = { name: p.functionCall.name, response: { result: runTool_(p.functionCall, state) } };
      if (p.functionCall.id) r.id = p.functionCall.id;
      return { functionResponse: r };
    });
    state.contents.push({ role: 'user', parts: responses });
  }
  state.answer = state.answer || 'הגעתי למספר הצעדים המרבי. זה מה שהספקתי להכין:';
  return true;
}

function saveState_(state) {
  var id = state.id || (state.id = Utilities.getUuid().slice(0, 8));
  var json = JSON.stringify(state);
  // מקצרים תוצאות כלים ישנות (מהישנה לחדשה) עד שנכנס, ומשאירים את התוכנית שלמה
  for (var i = 0; json.length > 90000 && i < state.contents.length - 1; i++) {
    (state.contents[i].parts || []).forEach(function (p) { if (p.functionResponse) p.functionResponse.response = { result: { note: 'קוצר' } }; });
    json = JSON.stringify(state);
  }
  if (json.length > 90000) { state.contents = []; state.steps = AGENT_STEPS; json = JSON.stringify(state); }
  CacheService.getUserCache().put('agent:' + id, json, 3600);
  return id;
}
function loadState_(id) { var s = CacheService.getUserCache().get('agent:' + id); return s ? JSON.parse(s) : null; }

function doAgent(e) {
  tStart_();
  var p = (e.commonEventObject && e.commonEventObject.parameters) || {};
  try {
    var state;
    if (p.id) {
      state = loadState_(p.id);
      if (!state) return toast_('פג תוקף הבקשה. כתוב אותה שוב.');
      // המשך שיחה: המשתמש ענה לסוכן מתוך כרטיס התשובה
      var reply = p.reply ? (input_(e, 'reply')[0] || '').trim() : '';
      if (p.reply && !reply) return toast_('כתוב תשובה.');
      if (reply) {
        if (!state.contents.length) state.contents.push({ role: 'user', parts: [{ text: state.ask }] }, { role: 'model', parts: [{ text: state.answer || '' }] });
        state.contents.push({ role: 'user', parts: [{ text: reply }] });
        state.ask = reply; state.answer = ''; state.steps = 0; state.shows = []; state.searchQ = '';
      }
    } else {
      var ask = (input_(e, 'cmd')[0] || '').trim();
      if (!ask) return toast_('כתוב מה לעשות.');
      state = { ask: ask, contents: [{ role: 'user', parts: [{ text: ask }] }], plan: [], steps: 0, model: '' };
    }
    var done = agentLoop_(state);
    saveState_(state);
    runlog_('agent', true, '');
    var card = done ? planCard_(state) : busyCard_(state);
    // "המשך" מחליף את כרטיס ההמתנה במקום לערום עוד אחד, כדי ש"חזרה" תוביל לדף הבית
    if (p.id && !p.reply) return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(card)).build();
    return nav_(card);
  } catch (err) {
    runlog_('agent', false, err.message);
    return nav_(errCard_(err.message));
  }
}

function busyCard_(state) {
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('🤖 עדיין עובד…').setSubtitle(cut_(state.ask, 60)))
    .addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText('המשימה ארוכה. ' + state.plan.length + ' הצעות מוכנות עד עכשיו.'))
      .addWidget(btn_('המשך', 'doAgent', { id: state.id }, true)).addWidget(tWidget_())).build();
}

// תשובת ג'מיני לכרטיס: קישורים (מרקדאון או כתובת גלויה) הופכים ללחיצים, **מודגש** למודגש, והשאר מוגן
function richText_(txt) {
  var links = [];
  var keep = function (label, url) { links.push('<a href="' + url.replace(/"/g, '%22') + '">' + esc_(label) + '</a>'); return '\u0000' + (links.length - 1) + '\u0000'; };
  var s = String(txt || '')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, function (m, label, url) { return keep(label, url); })
    .replace(/https:\/\/[^\s<>"')\]]+/g, function (url) { return keep(/mail\.google\.com/.test(url) ? 'פתח ב-Gmail' : url, url); });
  s = esc_(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  return s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return links[Number(i)]; });
}

function planLine_(it) {
  if (it.kind === 'draft') return it.mode === 'reply' ? '✏️ טיוטת תשובה' : '✏️ טיוטה חדשה אל ' + it.to;
  return ACTIONS_[it.action].he + (it.label ? ' "' + it.label + '"' : '') + ' · ' + it.ids.length + (it.capped ? '+' : '') + ' שיחות';
}

function planCard_(state) {
  var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('🤖 ' + cut_(state.ask, 50)));
  if (state.answer) c.addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText(richText_(state.answer))));
  if (state.searchQ) c.addSection(CardService.newCardSection().addWidget(CardService.newTextButton().setText('🔎 הצג בחיפוש של Gmail: ' + cut_(state.searchQ, 40))
    .setOpenLink(CardService.newOpenLink().setUrl(gmailUrl_('search/' + encodeURIComponent(state.searchQ))))));
  (state.shows || []).forEach(function (id) { var s = showSection_(id); if (s) c.addSection(s); });
  if (state.plan.length) {
    var sec = CardService.newCardSection().setHeader('התוכנית. שום דבר עוד לא בוצע:');
    var sel = CardService.newSelectionInput().setType(CardService.SelectionInputType.CHECK_BOX).setFieldName('p');
    state.plan.forEach(function (it, i) { sel.addItem(planLine_(it), String(i), it.action !== 'trash'); });
    sec.addWidget(sel);
    state.plan.forEach(function (it) {
      var txt = it.kind === 'draft' ? esc_(cut_(it.body, 300)) :
        esc_(it.reason) + '<br><font color="#5f6368">' + it.subjects.map(function (s) { return '• ' + esc_(cut_(s, 60)); }).join('<br>') + '</font>';
      sec.addWidget(CardService.newDecoratedText().setTopLabel(planLine_(it)).setText(txt).setWrapText(true));
    });
    if (state.plan.some(function (it) { return it.action === 'trash'; })) sec.addWidget(CardService.newTextParagraph().setText('<font color="#d93025">העברה לאשפה לא מסומנת מראש. סמן אותה רק אם אתה בטוח.</font>'));
    c.addSection(sec);
    c.addSection(CardService.newCardSection().addWidget(CardService.newButtonSet()
      .addButton(btn_('✅ בצע את המסומנים', 'doExec', { id: state.id }, true)).addButton(btn_('ביטול', 'goHome'))));
  }
  // תיבה להמשך השיחה, כדי שאפשר לענות לסוכן כשהוא שואל משהו
  c.addSection(CardService.newCardSection().setHeader('💬 להמשיך')
    .addWidget(CardService.newTextInput().setFieldName('reply').setMultiline(true).setTitle('תשובה או בקשה נוספת'))
    .addWidget(btn_('שלח', 'doAgent', { id: state.id, reply: '1' }, !state.plan.length)));
  c.addSection(CardService.newCardSection().addWidget(tWidget_()).addWidget(CardService.newTextParagraph().setText('<font color="#9aa0a6">מודל: ' + esc_(state.model) + ' · צעדים: ' + state.steps + '</font>')));
  return c.build();
}

// ---------- ביצוע ----------
function threadsOf_(ids) { return ids.map(function (id) { try { return GmailApp.getThreadById(id); } catch (e) { return null; } }).filter(Boolean); }
function chunks_(arr, n, fn) { for (var k = 0; k < arr.length; k += n) fn(arr.slice(k, k + n)); }

// מבצע פעולה אחת על רשימת מזהים. משמש גם לביצוע וגם לביטול.
function applyAction_(action, ids, label) {
  if (action === 'untrash') { var G = globalThis['Gm' + 'ail']; ids.forEach(function (id) { G.Users.Threads.untrash('me', id); }); return; }
  var ts = threadsOf_(ids);
  if (action === 'star' || action === 'unstar') {
    var last = GmailApp.getMessagesForThreads(ts).map(function (m) { return m[m.length - 1]; });
    chunks_(last, 100, function (p) { if (action === 'star') GmailApp.starMessages(p); else GmailApp.unstarMessages(p); });
    return;
  }
  var lab = null;
  if (action === 'add_label') lab = GmailApp.getUserLabelByName(label) || GmailApp.createLabel(label);
  if (action === 'remove_label') { lab = GmailApp.getUserLabelByName(label); if (!lab) return; }
  chunks_(ts, 100, function (p) {
    switch (action) {
      case 'archive': GmailApp.moveThreadsToArchive(p); break;
      case 'trash': GmailApp.moveThreadsToTrash(p); break;
      case 'move_to_inbox': GmailApp.moveThreadsToInbox(p); break;
      case 'mark_read': GmailApp.markThreadsRead(p); break;
      case 'mark_unread': GmailApp.markThreadsUnread(p); break;
      case 'add_label': lab.addToThreads(p); break;
      case 'remove_label': lab.removeFromThreads(p); break;
    }
  });
}

function doExec(e) {
  tStart_();
  try {
    var state = loadState_(e.commonEventObject.parameters.id);
    if (!state) return toast_('פג תוקף התוכנית. בקש שוב.');
    var chosen = input_(e, 'p').map(Number);
    if (!chosen.length) return toast_('לא סומן כלום.');
    memDecisions_(state.plan, chosen);
    var done = [], logIds = [];
    chosen.forEach(function (i) {
      var it = state.plan[i]; if (!it || it.done) return;
      if (it.kind === 'draft') {
        var d = it.mode === 'reply' ? GmailApp.getThreadById(it.thread_id).getMessages().pop().createDraftReply(it.body)
                                    : GmailApp.createDraft(it.to, it.subject, it.body);
        logIds.push(logAdd_({ action: 'draft', draftId: d.getId(), desc: planLine_(it) }));
      } else {
        applyAction_(it.action, it.ids, it.label);
        logIds.push(logAdd_({ action: it.action, label: it.label, ids: it.ids, desc: planLine_(it) + ' · ' + cut_(it.reason, 60) }));
      }
      it.done = true; done.push(planLine_(it));
    });
    saveState_(state);
    runlog_('exec', true, done.length + ' פעולות');
    var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('✅ בוצע'))
      .addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText(done.map(esc_).join('<br>')))
        .addWidget(CardService.newButtonSet().addButton(btn_('↩️ בטל את כל זה', 'doUndo', { ids: logIds.join(',') }))
          .addButton(btn_('לדף הבית', 'goHome', {}, true)))
        .addWidget(tWidget_()));
    return nav_(c.build());
  } catch (err) {
    runlog_('exec', false, err.message);
    return nav_(errCard_(err.message));
  }
}

// ---------- יומן וביטול ----------
var LOG_SEQ_ = 0; // מונה בתוך אותה ריצה: שתי רשומות באותה אלפית שנייה שומרות על הסדר
function logAdd_(entry) {
  var props = PropertiesService.getUserProperties();
  var key = 'LOG_' + Date.now() + '_' + ('00' + (LOG_SEQ_++ % 1000)).slice(-3);
  entry.t = Date.now();
  if (entry.ids) entry.ids = entry.ids.join(',');
  props.setProperty(key, JSON.stringify(entry));
  var keys = props.getKeys().filter(function (k) { return k.indexOf('LOG_') === 0; }).sort();
  keys.slice(0, Math.max(0, keys.length - 30)).forEach(function (k) { props.deleteProperty(k); });
  return key;
}
function logList_() {
  var all = PropertiesService.getUserProperties().getProperties();
  return Object.keys(all).filter(function (k) { return k.indexOf('LOG_') === 0; }).sort().reverse()
    .map(function (k) { var v = JSON.parse(all[k]); v.key = k; return v; });
}
function undoOne_(key) {
  var props = PropertiesService.getUserProperties(), raw = props.getProperty(key);
  if (!raw) return 'לא נמצא ביומן';
  var en = JSON.parse(raw);
  if (en.undone) return 'כבר בוטל';
  if (en.action === 'draft') { try { GmailApp.getDraft(en.draftId).deleteDraft(); } catch (e) {} }
  else applyAction_(ACTIONS_[en.action].undo, en.ids ? en.ids.split(',') : [], en.label);
  en.undone = true; props.setProperty(key, JSON.stringify(en));
  return '';
}

function doUndo(e) {
  tStart_();
  try {
    var keys = String(e.commonEventObject.parameters.ids || '').split(',').filter(String), errs = [];
    keys.forEach(function (k) { var r = undoOne_(k); if (r) errs.push(r); });
    runlog_('undo', true, keys.length + '');
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(errs.length ? 'חלק לא בוטל: ' + errs.join(', ') : 'בוטל ✓'))
      .setNavigation(CardService.newNavigation().updateCard(logCard_())).build();
  } catch (err) {
    runlog_('undo', false, err.message);
    return nav_(errCard_(err.message));
  }
}

function openLog() { return nav_(logCard_()); }
function logCard_() {
  var sec = CardService.newCardSection();
  var list = logList_().slice(0, 15);
  if (!list.length) sec.addWidget(CardService.newTextParagraph().setText('עוד לא בוצעה שום פעולה.'));
  list.forEach(function (en) {
    var w = CardService.newDecoratedText().setTopLabel(Utilities.formatDate(new Date(en.t), 'Asia/Jerusalem', 'dd/MM HH:mm') + (en.auto ? ' · אוטומטי' : '') + (en.undone ? ' · בוטל' : ''))
      .setText(esc_(en.desc || en.action)).setWrapText(true);
    if (!en.undone) w.setButton(CardService.newTextButton().setText('בטל').setOnClickAction(CardService.newAction().setFunctionName('doUndo').setParameters({ ids: en.key })));
    sec.addWidget(w);
  });
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('📜 מה עשיתי').setSubtitle('30 הפעולות האחרונות נשמרות'))
    .addSection(sec).addSection(CardService.newCardSection().addWidget(btn_('לדף הבית', 'goHome'))).build();
}

// ---------- יומן ריצות (לאבחון תקלות) ----------
function runlog_(fn, ok, note) {
  try {
    var props = PropertiesService.getUserProperties();
    var arr = JSON.parse(props.getProperty('RUNLOG') || '[]');
    arr.unshift({ t: Date.now(), fn: fn, ok: ok, ms: Date.now() - TM_.t0, note: cut_(note || '', 120), tries: TM_.tries.join(', ') });
    props.setProperty('RUNLOG', JSON.stringify(arr.slice(0, 12)));
  } catch (e) {}
}
function runlogText_() {
  var arr = JSON.parse(PropertiesService.getUserProperties().getProperty('RUNLOG') || '[]');
  if (!arr.length) return 'אין ריצות רשומות.';
  return arr.map(function (r) {
    return Utilities.formatDate(new Date(r.t), 'Asia/Jerusalem', 'HH:mm:ss') + ' ' + r.fn + ' ' + (r.ok ? '✓' : '✗') + ' ' + (r.ms / 1000).toFixed(1) + 'ש ' + esc_(r.note) + (r.tries ? ' <font color="#9aa0a6">[' + esc_(r.tries) + ']</font>' : '');
  }).join('<br>');
}
