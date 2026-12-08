// ===== כללים קבועים: עבודה ברקע כל שעה, גם כש-Gmail סגור =====
// המשתמש כותב כלל בעברית ← ג'מיני הופך אותו לחיפוש Gmail + פעולה ← תצוגה מקדימה ← שמירה.
// בזמן הריצה אין ג'מיני בכלל: רק החיפוש השמור והפעולה. כך אין טעויות הבנה ואין צריכת מכסה.
// ברקע מותרות רק פעולות הפיכות. אשפה לעולם לא (החלטת המשתמש, 08/12/2026). כל פעולה נרשמת ביומן עם "בטל".

var BG_ACTIONS = ['archive', 'mark_read', 'mark_unread', 'star', 'unstar', 'add_label', 'remove_label', 'move_to_inbox'];
var MAX_RULES = 20;
var RULE_WINDOW = ' newer_than:2d'; // בכל ריצה שעתית מטפלים רק במה שהגיע ביומיים האחרונים

function rulesGet_() { return JSON.parse(PropertiesService.getUserProperties().getProperty('RULES') || '[]'); }
function rulesSet_(rules) { PropertiesService.getUserProperties().setProperty('RULES', JSON.stringify(rules)); ensureTrigger_(rules); }

// מפעיל ריצה שעתית כשיש כלל פעיל, ומכבה אותה כשאין
function ensureTrigger_(rules) {
  var any = rules.some(function (r) { return r.on; });
  var mine = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'runRules'; });
  if (any && !mine.length) ScriptApp.newTrigger('runRules').timeBased().everyHours(1).create();
  if (!any) mine.forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function ruleLine_(r) {
  return ACTIONS_[r.action].he + (r.label ? ' "' + r.label + '"' : '');
}

// ---------- מסך הכללים ----------
function openRules() { return nav_(rulesCard_()); }
function rulesCard_() {
  var rules = rulesGet_();
  var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('⚙️ כללים קבועים').setSubtitle('רצים כל שעה על מה שהגיע ביומיים האחרונים'));
  var add = CardService.newCardSection().setHeader('כלל חדש')
    .addWidget(CardService.newTextInput().setFieldName('rule').setMultiline(true).setTitle('כתוב בעברית רגילה')
      .setHint('למשל: כל קבלה מאמזון ← תווית קניות וארכיון'))
    .addWidget(btn_('בדוק', 'doRuleDraft', {}, true))
    .addWidget(CardService.newTextParagraph().setText('<font color="#5f6368">ברקע אין העברה לאשפה, רק פעולות שאפשר לבטל.</font>'));
  c.addSection(add);
  var sec = CardService.newCardSection().setHeader(rules.length ? 'הכללים שלך' : 'עוד אין כללים');
  rules.forEach(function (r) {
    sec.addWidget(CardService.newDecoratedText()
      .setTopLabel((r.on ? '🟢 פעיל' : '⚪ כבוי') + (r.last ? ' · ריצה אחרונה ' + Utilities.formatDate(new Date(r.last), 'Asia/Jerusalem', 'dd/MM HH:mm') + ' · ' + (r.lastCount || 0) : ''))
      .setText('<b>' + esc_(r.text) + '</b><br>' + ruleLine_(r) + ' · <font color="#5f6368">' + esc_(r.query) + '</font>').setWrapText(true));
    sec.addWidget(CardService.newButtonSet()
      .addButton(btn_(r.on ? 'כבה' : 'הפעל', 'doRuleToggle', { id: r.id }))
      .addButton(btn_('הרץ עכשיו', 'doRuleRun', { id: r.id }))
      .addButton(btn_('מחק', 'doRuleDelete', { id: r.id })));
  });
  c.addSection(sec);
  c.addSection(CardService.newCardSection().addWidget(CardService.newButtonSet().addButton(btn_('📜 מה עשיתי', 'openLog')).addButton(btn_('לדף הבית', 'goHome'))));
  return c.build();
}

// ---------- טיוטת כלל: ג'מיני מתרגם, אנחנו מציגים מה ייתפס ----------
function doRuleDraft(e) {
  tStart_();
  try {
    var text = (input_(e, 'rule')[0] || '').trim();
    if (!text) return toast_('כתוב כלל.');
    if (rulesGet_().length >= MAX_RULES) return toast_('אפשר עד ' + MAX_RULES + ' כללים.');
    var out = gemini_('המר כלל של משתמש לתיבת Gmail לחיפוש Gmail ופעולה אחת.\n' +
      'פעולות מותרות בלבד: ' + BG_ACTIONS.join(', ') + '. אסור trash: אם המשתמש ביקש מחיקה, השתמש ב-archive וציין זאת ב-explain.\n' +
      'תחביר חיפוש: from:, to:, subject:, category:, has:attachment, label:, "ביטוי". בלי newer_than/older_than (המערכת מוסיפה).\n' +
      'אם יש שתי פעולות (למשל תווית וגם ארכיון), החזר אותן במערך actions.\n' +
      'החזר JSON בלבד: {"query":"...","actions":[{"action":"...","label":"שם תווית או ריק"}],"explain":"משפט קצר בעברית מה הכלל יעשה"}\n' +
      'הכלל: ' + text);
    var acts = (out.actions || []).filter(function (a) { return BG_ACTIONS.indexOf(a.action) >= 0 && (!/label/.test(a.action) || a.label); });
    if (!out.query || !acts.length) return nav_(errCard_('לא הצלחתי להבין את הכלל. נסה לנסח אחרת, למשל: "מיילים מ-X ← ארכיון".'));
    var draft = { text: text, query: String(out.query), actions: acts, explain: out.explain || '' };
    var now = GmailApp.search('(' + draft.query + ')', 0, 100).length;
    var fresh = GmailApp.search('(' + draft.query + ')' + RULE_WINDOW, 0, 100).length;
    CacheService.getUserCache().put('ruledraft', JSON.stringify(draft), 1800);
    var sec = CardService.newCardSection()
      .addWidget(CardService.newTextParagraph().setText(esc_(draft.explain)))
      .addWidget(CardService.newDecoratedText().setTopLabel('מה יקרה').setText(acts.map(function (a) { return ruleLine_(a); }).join(' + ')).setWrapText(true))
      .addWidget(CardService.newDecoratedText().setTopLabel('חיפוש').setText(esc_(draft.query)).setWrapText(true))
      .addWidget(CardService.newDecoratedText().setTopLabel('כמה מיילים זה תופס').setText('כרגע בתיבה: ' + now + (now === 100 ? '+' : '') + ' · מהיומיים האחרונים: ' + fresh).setWrapText(true));
    var btns = CardService.newButtonSet().addButton(btn_('שמור כלל', 'doRuleSave', { applyAll: '' }, true));
    if (now) btns.addButton(btn_('שמור והחל גם על הקיימים', 'doRuleSave', { applyAll: '1' }));
    btns.addButton(btn_('ביטול', 'openRules'));
    return nav_(CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('בדיקת כלל').setSubtitle(cut_(text, 60)))
      .addSection(sec).addSection(CardService.newCardSection().addWidget(btns).addWidget(tWidget_())).build());
  } catch (err) { return nav_(errCard_(err.message)); }
}

function doRuleSave(e) {
  try {
    var draft = JSON.parse(CacheService.getUserCache().get('ruledraft') || 'null');
    if (!draft) return toast_('פג תוקף. כתוב את הכלל שוב.');
    var rules = rulesGet_();
    var made = draft.actions.map(function (a, i) {
      return { id: Date.now().toString(36) + i, text: draft.text, query: draft.query, action: a.action, label: a.label || '', on: true, created: Date.now() };
    });
    rulesSet_(rules.concat(made).slice(0, MAX_RULES));
    CacheService.getUserCache().remove('ruledraft');
    var moved = 0;
    if (e.commonEventObject.parameters.applyAll) made.forEach(function (r) { moved += runRule_(r, true); });
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText('הכלל נשמר' + (moved ? ' והוחל על ' + moved + ' שיחות' : '') + ' ✓'))
      .setNavigation(CardService.newNavigation().popCard().updateCard(rulesCard_())).build();
  } catch (err) { return nav_(errCard_(err.message)); }
}

function ruleById_(rules, id) { return rules.filter(function (r) { return r.id === id; })[0]; }
function doRuleToggle(e) {
  var rules = rulesGet_(), r = ruleById_(rules, e.commonEventObject.parameters.id);
  if (r) { r.on = !r.on; rulesSet_(rules); }
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(rulesCard_())).build();
}
function doRuleDelete(e) {
  var id = e.commonEventObject.parameters.id;
  rulesSet_(rulesGet_().filter(function (r) { return r.id !== id; }));
  return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText('הכלל נמחק'))
    .setNavigation(CardService.newNavigation().updateCard(rulesCard_())).build();
}
function doRuleRun(e) {
  try {
    var rules = rulesGet_(), r = ruleById_(rules, e.commonEventObject.parameters.id);
    if (!r) return toast_('הכלל לא נמצא.');
    var n = runRule_(r, false);
    rulesSet_(rules);
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(n ? n + ' שיחות טופלו (אפשר לבטל ב"מה עשיתי")' : 'אין כרגע מיילים חדשים שמתאימים'))
      .setNavigation(CardService.newNavigation().updateCard(rulesCard_())).build();
  } catch (err) { return nav_(errCard_(err.message)); }
}

// ---------- הריצה עצמה ----------
// מחזיר כמה שיחות שונו. all=true: על כל מה שבתיבה (רק לפי בקשה מפורשת בשמירה).
function runRule_(r, all) {
  if (BG_ACTIONS.indexOf(r.action) < 0) return 0; // הגנה כפולה: גם כלל ישן או משובש לא יעביר לאשפה
  var q = '(' + r.query + ')' + actionFilter_(r.action, r.label) + protectedQ_(r.action) + (all ? '' : RULE_WINDOW);
  var ids = GmailApp.search(q, 0, MAX_IDS).map(function (t) { return t.getId(); });
  r.last = Date.now(); r.lastCount = ids.length;
  if (!ids.length) return 0;
  applyAction_(r.action, ids, r.label);
  logAdd_({ action: r.action, label: r.label, ids: ids, auto: true, desc: '⚙️ כלל: ' + cut_(r.text, 50) + ' · ' + ruleLine_(r) + ' · ' + ids.length + ' שיחות' });
  return ids.length;
}

// נקרא מהטריגר השעתי. בלי ממשק: רק ריצה ורישום.
function runRules() {
  var lock = LockService.getUserLock();
  if (!lock.tryLock(5000)) return;
  try {
    tStart_();
    var rules = rulesGet_(), total = 0, errs = [];
    rules.forEach(function (r) {
      if (!r.on) return;
      try { total += runRule_(r, false); } catch (e) { errs.push(cut_(r.text, 30) + ': ' + e.message); }
    });
    PropertiesService.getUserProperties().setProperty('RULES', JSON.stringify(rules));
    runlog_('rules', !errs.length, total + ' שיחות' + (errs.length ? ' · ' + errs.join(' | ') : ''));
  } finally { lock.releaseLock(); }
}
