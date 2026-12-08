// ===== זיכרון: שולחים מוגנים, הערות קבועות, ומה המשתמש אישר או דחה =====
// הכול נשמר אצל המשתמש בלבד (UserProperties, ערך אחד עד 9KB).
// שולח מוגן: שום פעולה של הסוכן או של כלל ברקע לא נוגעת בשיחות ממנו (חוץ מהחזרה לדואר נכנס ושחזור מאשפה).

var MEM_LIMITS = { protected: 50, notes: 30, history: 20 };
var MEM_SAFE = ['move_to_inbox', 'untrash']; // פעולות שמותר לעשות גם על שולח מוגן

function memGet_() {
  var m = JSON.parse(PropertiesService.getUserProperties().getProperty('MEM') || '{}');
  m.protected = m.protected || []; m.notes = m.notes || []; m.history = m.history || [];
  return m;
}
function memSet_(m) {
  m.protected = m.protected.slice(-MEM_LIMITS.protected);
  m.notes = m.notes.slice(-MEM_LIMITS.notes);
  m.history = m.history.slice(-MEM_LIMITS.history);
  PropertiesService.getUserProperties().setProperty('MEM', JSON.stringify(m));
}

// כתובת או דומיין: משאירים רק תווים שמתאימים לכתובת מייל
function cleanSender_(s) {
  var t = String(s || '').toLowerCase().trim();
  var m = t.match(/<([^>]+)>/); if (m) t = m[1];
  return t.replace(/[^a-z0-9@._+\-]/g, '');
}

// תוספת לחיפוש Gmail שמוציאה שולחים מוגנים
function protectedQ_(action) {
  if (MEM_SAFE.indexOf(action) >= 0) return '';
  return memGet_().protected.map(function (s) { return ' -from:' + s; }).join('');
}
// האם שיחה כוללת הודעה משולח מוגן
function isProtected_(thread, action) {
  if (MEM_SAFE.indexOf(action) >= 0) return false;
  var list = memGet_().protected; if (!list.length) return false;
  return thread.getMessages().some(function (msg) {
    var f = cleanSender_(msg.getFrom());
    return list.some(function (p) { return f === p || f.slice(-(p.length + 1)) === '@' + p || f.slice(-(p.length + 1)) === '.' + p; });
  });
}

// טקסט שנכנס להנחיות של ג'מיני
function memText_() {
  var m = memGet_(), out = [];
  if (m.protected.length) out.push('שולחים מוגנים (לעולם לא להציע עליהם פעולה): ' + m.protected.join(', ') + '.');
  if (m.notes.length) out.push('דברים שהמשתמש ביקש לזכור:\n' + m.notes.map(function (n) { return '- ' + n; }).join('\n'));
  var yes = m.history.filter(function (h) { return h.ok; }), no = m.history.filter(function (h) { return !h.ok; });
  if (yes.length) out.push('הצעות שהמשתמש אישר לאחרונה: ' + yes.slice(-8).map(function (h) { return h.a + ' (' + h.r + ')'; }).join('; ') + '.');
  if (no.length) out.push('הצעות שהמשתמש דחה לאחרונה, אל תציע דומות בלי סיבה טובה: ' + no.slice(-8).map(function (h) { return h.a + ' (' + h.r + ')'; }).join('; ') + '.');
  return out.length ? '\nזיכרון:\n' + out.join('\n') : '';
}

// נרשם אחרי "בצע": מה סומן ומה לא
function memDecisions_(plan, chosen) {
  var m = memGet_();
  plan.forEach(function (it, i) {
    if (it.kind !== 'action') return;
    m.history.push({ a: ACTIONS_[it.action].he + (it.label ? ' "' + it.label + '"' : ''), r: cut_(it.reason || '', 60), ok: chosen.indexOf(i) >= 0 });
  });
  memSet_(m);
}

// כלי לג'מיני: לזכור שולח מוגן או הערה (רק מגביל או מכוון, לא מזיז מיילים)
function toolRemember_(a) {
  var m = memGet_(), v = String(a.value || '').trim();
  if (!v) return { error: 'חסר value' };
  if (a.kind === 'protected') {
    var s = cleanSender_(v);
    if (s.length < 3 || s.indexOf('.') < 0) return { error: 'צריך כתובת מייל או דומיין, למשל bank.co.il' };
    if (m.protected.indexOf(s) < 0) m.protected.push(s);
    memSet_(m); return { ok: 'נשמר כשולח מוגן: ' + s };
  }
  if (a.kind === 'note') {
    v = cut_(v, 200);
    if (m.notes.indexOf(v) < 0) m.notes.push(v);
    memSet_(m); return { ok: 'נשמר בזיכרון' };
  }
  return { error: 'kind חייב להיות protected או note' };
}

// ---------- מסך הזיכרון ----------
function openMemory() { return nav_(memCard_()); }
function memCard_() {
  var m = memGet_();
  var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('🧠 זיכרון').setSubtitle('מה הסוכן יודע עליך'));
  var p = CardService.newCardSection().setHeader('🛡️ שולחים מוגנים: לא נוגעים בהם אף פעם')
    .addWidget(CardService.newTextInput().setFieldName('sender').setTitle('כתובת או דומיין').setHint('למשל bank.co.il או boss@work.com'))
    .addWidget(btn_('הוסף', 'doMemAdd', {}, true));
  m.protected.forEach(function (s, i) {
    p.addWidget(CardService.newDecoratedText().setText(esc_(s)).setButton(btn_('הסר', 'doMemDel', { kind: 'protected', i: String(i) })));
  });
  c.addSection(p);
  var n = CardService.newCardSection().setHeader('📝 דברים לזכור')
    .addWidget(CardService.newTextInput().setFieldName('note').setTitle('הערה לסוכן').setHint('למשל: מיילים מהישיבה תמיד חשובים'))
    .addWidget(btn_('שמור', 'doMemAdd', {}, true));
  m.notes.forEach(function (t, i) {
    n.addWidget(CardService.newDecoratedText().setText(esc_(t)).setWrapText(true).setButton(btn_('הסר', 'doMemDel', { kind: 'notes', i: String(i) })));
  });
  c.addSection(n);
  var yes = m.history.filter(function (h) { return h.ok; }).length;
  var h = CardService.newCardSection().setHeader('📊 מה למד מההחלטות שלך')
    .addWidget(CardService.newTextParagraph().setText(m.history.length ? 'זוכר ' + m.history.length + ' החלטות אחרונות: אישרת ' + yes + ', דחית ' + (m.history.length - yes) + '.' : 'עוד אין החלטות.'));
  if (m.history.length) h.addWidget(btn_('שכח את ההחלטות', 'doMemDel', { kind: 'history' }));
  c.addSection(h);
  c.addSection(CardService.newCardSection().addWidget(btn_('לדף הבית', 'goHome')));
  return c.build();
}
function doMemAdd(e) {
  var s = (input_(e, 'sender')[0] || '').trim(), t = (input_(e, 'note')[0] || '').trim();
  if (!s && !t) return toast_('כתוב כתובת או הערה.');
  var msg = [];
  if (s) { var r = toolRemember_({ kind: 'protected', value: s }); msg.push(r.ok || r.error); }
  if (t) { var r2 = toolRemember_({ kind: 'note', value: t }); msg.push(r2.ok || r2.error); }
  return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(msg.join(' · ')))
    .setNavigation(CardService.newNavigation().updateCard(memCard_())).build();
}
function doMemDel(e) {
  var p = e.commonEventObject.parameters, m = memGet_();
  if (p.kind === 'history') m.history = [];
  else if (m[p.kind]) m[p.kind].splice(Number(p.i), 1);
  memSet_(m);
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(memCard_())).build();
}
