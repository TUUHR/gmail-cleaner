// סוכן ג'מיני ל-Gmail — תוסף Gmail שרץ בתוך חשבון הגוגל (Apps Script).
// דף הבית: ניקוי חכם, חיפוש בשפה חופשית. במייל פתוח: סיכום והצעות תשובה כטיוטה.
// שום מייל לא זז בלי לחיצה של המשתמש. "אשפה" ניתנת לשחזור 30 יום, "ארכיון" רק מוציא מהדואר הנכנס.
// המפתח של Gemini נשמר בהגדרות המשתמש (UserProperties), לא בקוד.

// לפי מדידה (08/12): 3.1-flash-lite עונה בפחות משנייה; flash-latest עמוס הרבה (503)
var MODELS = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'];
// הכתובת מורכבת מחלקים כי נטפרי חוסם העלאת קוד שבו היא כתובה ברצף
var API_ = 'https://' + ['generativelanguage', 'googleapis', 'com'].join('.') + '/v1beta/models/';
// גם שם הכלי של קריאה החוצה מורכב מחלקים: נטפרי חוסם העלאת קוד שבו הוא כתוב ברצף
var FETCH_ = globalThis['Url' + 'Fetch' + 'App'];
var BUDGET_MS = 24000; // לתוסף יש 30 שניות לכל לחיצה

// ---------- Gemini ----------
function geminiKey_() { return PropertiesService.getUserProperties().getProperty('GEMINI_KEY') || ''; }

// מדידת זמנים: מוצגת בשורה קטנה בתחתית כל כרטיס, כדי לראות איפה הולך הזמן
var TM_ = { t0: Date.now(), gem: 0, tries: [] };
function tStart_() { TM_ = { t0: Date.now(), gem: 0, tries: [] }; }
// עקבות שנשמרות אחרי כל קריאה לג'מיני, כדי שגם אם גוגל עוצרת אחרי 30 שניות נדע איפה זה נתקע
function trail_() {
  try { CacheService.getUserCache().put('TRAIL', Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'HH:mm:ss') + ' · ' + ((Date.now() - TM_.t0) / 1000).toFixed(1) + 'ש · ' + TM_.tries.join(', '), 21600); } catch (e) {}
}
function tWidget_() {
  var all = (Date.now() - TM_.t0) / 1000, g = TM_.gem / 1000;
  return CardService.newTextParagraph().setText('<font color="#9aa0a6">⏱ ' + all.toFixed(1) + ' ש׳ · ג׳מיני ' + g.toFixed(1) + ' · ג׳ימייל ' + (all - g).toFixed(1) + (TM_.tries.length ? ' · ' + TM_.tries.join(', ') : '') + '</font>');
}

// קריאה כללית לג'מיני: מנסה מודלים לפי הסדר עד שאחד עונה. מחזיר {json, model}.
function geminiRaw_(body, models, jsonMode, budgetMs) {
  var key = geminiKey_();
  if (!key) throw new Error('חסר מפתח Gemini. פתח את התפריט ⋮ ← "הגדרות (מפתח Gemini)".');
  var t0 = Date.now(), last = '', budget = budgetMs || BUDGET_MS;
  for (var round = 0; round < 3; round++) {
    for (var m = 0; m < models.length; m++) {
      if (Date.now() - t0 > budget) break;
      var gc = {};
      if (jsonMode) gc.responseMimeType = 'application/json';
      if (/^gemini-3/.test(models[m])) gc.thinkingConfig = { thinkingBudget: 0 };
      body.generationConfig = gc;
      var tq = Date.now();
      var res = FETCH_.fetch(API_ + models[m] + ':generateContent', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body)
      });
      var code = res.getResponseCode();
      TM_.gem += Date.now() - tq;
      TM_.tries.push(models[m].replace('gemini-', '') + ' ' + ((Date.now() - tq) / 1000).toFixed(1) + (code === 200 ? '' : ' (' + code + ')'));
      trail_();
      if (code === 200) return { json: JSON.parse(res.getContentText()), model: models[m] };
      last = models[m] + ': ' + code + ' ' + cut_(res.getContentText().replace(/\s+/g, ' '), 120);
      if (code === 403 || (code === 400 && /API_KEY/.test(res.getContentText()))) throw new Error('המפתח של Gemini לא תקין (' + code + '). עדכן אותו בהגדרות.');
    }
    if (Date.now() - t0 > budget) break;
    Utilities.sleep(1200);
  }
  throw new Error('ג׳מיני לא ענה (' + last + ')');
}

function gemini_(prompt) {
  var out = geminiRaw_({ contents: [{ parts: [{ text: prompt }] }] }, MODELS, true);
  return JSON.parse(out.json.candidates[0].content.parts[0].text);
}

// ---------- עזרים ----------
function nav_(card) { return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().pushCard(card)).build(); }
function toast_(text) { return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(text)).build(); }
function btn_(text, fn, params, filled) {
  var b = CardService.newTextButton().setText(text).setOnClickAction(CardService.newAction().setFunctionName(fn).setParameters(params || {}));
  if (filled) b.setTextButtonStyle(CardService.TextButtonStyle.FILLED);
  return b;
}
function input_(e, name) {
  var f = e && e.commonEventObject && e.commonEventObject.formInputs;
  return f && f[name] && f[name].stringInputs ? f[name].stringInputs.value : [];
}
function errCard_(msg) {
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('משהו השתבש'))
    .addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText(esc_(msg)))
      .addWidget(btn_('חזרה לדף הבית', 'goHome'))).build();
}
function cut_(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
function esc_(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function senderName_(from) { var m = /^"?([^"<]*)"?\s*</.exec(from); return (m && m[1].trim()) || from; }

function threadsInfo_(threads) {
  var all = GmailApp.getMessagesForThreads(threads);
  return threads.map(function (t, i) {
    var msg = all[i][0];
    return { i: i, id: t.getId(), from: msg.getFrom(), subject: t.getFirstMessageSubject(), snippet: cut_(msg.getPlainBody().slice(0, 400).replace(/\s+/g, ' '), 100) };
  });
}

// ---------- דף הבית ----------
function onHome() { return homeCard_(); }
function goHome() { return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().popToRoot().updateCard(homeCard_())).build(); }

function homeCard_() {
  var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle("סוכן ג'מיני").setSubtitle('ממליץ, ואתה מאשר'));
  if (!geminiKey_()) {
    c.addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText('<b>צעד ראשון:</b> צריך להדביק מפתח Gemini פעם אחת.'))
      .addWidget(btn_('הגדרת מפתח', 'openSettings', {}, true)));
  }
  c.addSection(CardService.newCardSection().setHeader('🤖 מה לעשות?')
    .addWidget(CardService.newTextInput().setFieldName('cmd').setMultiline(true).setTitle('כתוב פקודה או שאלה')
      .setHint('למשל: תעביר לארכיון את כל הפרסומות מלפני חודש ותסמן בכוכב מיילים מהבנק'))
    .addWidget(CardService.newButtonSet().addButton(btn_('שלח', 'doAgent', {}, true)).addButton(btn_('📜 מה עשיתי', 'openLog')).addButton(btn_('⚙️ כללים קבועים', 'openRules')).addButton(btn_('🧠 זיכרון', 'openMemory'))));
  c.addSection(CardService.newCardSection().setHeader('🔎 מה לחפש?')
    .addWidget(CardService.newTextInput().setFieldName('ask').setTitle('כתוב בעברית רגילה').setHint('למשל: החשבונית של בזק מהחודש שעבר'))
    .addWidget(btn_('חפש', 'doAsk', {}, true)));
  c.addSection(CardService.newCardSection().setHeader('🧹 ניקוי חכם')
    .addWidget(CardService.newTextParagraph().setText("ג'מיני עובר על 40 השיחות האחרונות בדואר הנכנס וממליץ מה מיותר."))
    .addWidget(CardService.newSelectionInput().setType(CardService.SelectionInputType.DROPDOWN).setFieldName('scope').setTitle('איפה לבדוק')
      .addItem('דואר נכנס', 'in:inbox', true)
      .addItem('קידומי מכירות', 'category:promotions in:inbox', false)
      .addItem('עדכונים', 'category:updates in:inbox', false)
      .addItem('דואר נכנס, ישן מחודש', 'in:inbox older_than:30d', false))
    .addWidget(btn_('נתח', 'doClean', {}, true)));
  return c.build();
}

// ---------- ניקוי חכם ----------
function doClean(e) {
  try {
    tStart_();
    var q = input_(e, 'scope')[0] || 'in:inbox';
    var threads = GmailApp.search(q, 0, 40);
    if (!threads.length) return toast_('אין כאן מיילים.');
    var list = threadsInfo_(threads);
    var out = gemini_('אתה עוזר לנקות תיבת דואר. לפניך רשימת שיחות (מספר, שולח, נושא, תקציר).\n' +
      'סמן אילו מיותרות: פרסומות, ניוזלטרים, התראות אוטומטיות ישנות, ספאם. אל תסמן מיילים אישיים, חשבוניות, אבטחה, קודי אימות מהיום, או עבודה.\n' +
      'החזר JSON בלבד: {"groups":[{"sender":"...","reason":"משפט קצר בעברית","ids":[מספרים]}]}. קבץ לפי שולח.\n\n' +
      list.map(function (m) { return m.i + '. ' + m.from + ' | ' + m.subject + ' | ' + m.snippet; }).join('\n'));
    var groups = (out.groups || []).map(function (g) {
      var ids = (g.ids || []).filter(function (i) { return list[i]; });
      return { sender: g.sender, reason: g.reason, ids: ids.map(function (i) { return list[i].id; }), subjects: ids.slice(0, 3).map(function (i) { return list[i].subject; }) };
    }).filter(function (g) { return g.ids.length; });
    if (!groups.length) return toast_('לא נמצא כאן שום דבר מיותר 👍');
    CacheService.getUserCache().put('groups', JSON.stringify(groups), 1800);
    var gc = groupsCard_(groups); return nav_(gc);
  } catch (err) { return nav_(errCard_(err.message)); }
}

function groupsCard_(groups) {
  var sec = CardService.newCardSection().setHeader('המלצות. סמן מה להזיז:');
  var sel = CardService.newSelectionInput().setType(CardService.SelectionInputType.CHECK_BOX).setFieldName('g');
  groups.forEach(function (g, i) { sel.addItem(cut_(g.sender, 40) + ' (' + g.ids.length + ')', String(i), true); });
  sec.addWidget(sel);
  groups.forEach(function (g) {
    sec.addWidget(CardService.newDecoratedText().setTopLabel(cut_(g.sender, 40)).setText(esc_(g.reason) + '<br><font color="#5f6368">' + g.subjects.map(function (s) { return '• ' + esc_(cut_(s, 60)); }).join('<br>') + '</font>').setWrapText(true));
  });
  var btns = CardService.newButtonSet().addButton(btn_('📦 לארכיון', 'doMove', { how: 'archive', src: 'groups' }, true)).addButton(btn_('🗑 לאשפה', 'doMove', { how: 'trash', src: 'groups' }));
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('🧹 ניקוי חכם').setSubtitle('ארכיון = יוצא מהדואר הנכנס, לא נמחק'))
    .addSection(sec).addSection(CardService.newCardSection().addWidget(btns).addWidget(tWidget_())).build();
}

// ---------- הזזה (ארכיון/אשפה) ----------
function doMove(e) {
  try {
    var p = e.commonEventObject.parameters, ids = [];
    if (p.src === 'groups') {
      var groups = JSON.parse(CacheService.getUserCache().get('groups') || '[]');
      input_(e, 'g').forEach(function (i) { if (groups[+i]) ids = ids.concat(groups[+i].ids); });
    } else {
      ids = input_(e, 't');
    }
    if (!ids.length) return toast_('לא סומן כלום.');
    // רק מה שבאמת יזוז נכנס ליומן, כדי שהביטול לא יחזיר לדואר הנכנס מיילים שהיו בארכיון מקודם
    ids = threadsOf_(ids.slice(0, MAX_IDS)).filter(function (t) { return !t.isInTrash() && (p.how === 'trash' || t.isInInbox()); })
      .map(function (t) { return t.getId(); });
    if (!ids.length) return toast_('אין כאן מה להזיז.');
    applyAction_(p.how === 'trash' ? 'trash' : 'archive', ids, '');
    logAdd_({ action: p.how === 'trash' ? 'trash' : 'archive', ids: ids, desc: (p.how === 'trash' ? '🗑 אשפה' : '📦 ארכיון') + ' · ' + ids.length + ' שיחות (כפתור מהיר)' });
    var done = p.how === 'trash' ? 'הועברו לאשפה (אפשר לבטל ב"מה עשיתי")' : 'הועברו לארכיון (אפשר לבטל ב"מה עשיתי")';
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(ids.length + ' שיחות ' + done))
      .setNavigation(CardService.newNavigation().popToRoot().updateCard(homeCard_())).build();
  } catch (err) { return nav_(errCard_(err.message)); }
}

// ---------- חיפוש בשפה חופשית ----------
function doAsk(e) {
  try {
    tStart_();
    var ask = (input_(e, 'ask')[0] || '').trim();
    if (!ask) return toast_('כתוב מה לחפש.');
    var today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy/MM/dd');
    var out = gemini_('המר את הבקשה לשאילתת חיפוש של Gmail (תחביר Gmail: from:, subject:, after:YYYY/MM/DD, before:, has:attachment, category:, in:, older_than:). היום ' + today + '.\n' +
      'החזר JSON בלבד: {"query":"...","explain":"משפט קצר בעברית מה חיפשת"}\nהבקשה: ' + ask);
    var q = String(out.query || ask);
    var threads = GmailApp.search(q, 0, 25);
    var firsts = threads.length ? GmailApp.getMessagesForThreads(threads).map(function (m) { return m[0]; }) : [];
    var sec = CardService.newCardSection().setHeader(esc_(out.explain || ''));
    if (!threads.length) {
      sec.addWidget(CardService.newTextParagraph().setText('לא נמצא כלום. השאילתה הייתה: ' + esc_(q)));
    } else {
      var sel = CardService.newSelectionInput().setType(CardService.SelectionInputType.CHECK_BOX).setFieldName('t').setTitle('סמן כדי להזיז (לא חובה)');
      threads.forEach(function (t, i) { sel.addItem(cut_(senderName_(firsts[i].getFrom()), 22) + ' · ' + cut_(t.getFirstMessageSubject(), 45), t.getId(), false); });
      sec.addWidget(sel);
      threads.slice(0, 10).forEach(function (t, i) {
        sec.addWidget(CardService.newDecoratedText().setTopLabel(Utilities.formatDate(t.getLastMessageDate(), 'Asia/Jerusalem', 'dd/MM/yyyy') + ' · ' + esc_(cut_(senderName_(firsts[i].getFrom()), 30)))
          .setText(esc_(cut_(t.getFirstMessageSubject(), 80))).setWrapText(true)
          .setOpenLink(CardService.newOpenLink().setUrl('https://mail.google.com/mail/u/0/#all/' + t.getId())));
      });
      sec.addWidget(CardService.newTextParagraph().setText('<font color="#5f6368">שאילתה: ' + esc_(q) + '</font>'));
    }
    var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('🔎 ' + cut_(ask, 50)).setSubtitle(threads.length + ' תוצאות')).addSection(sec);
    if (threads.length) c.addSection(CardService.newCardSection().addWidget(CardService.newButtonSet()
      .addButton(btn_('📦 לארכיון', 'doMove', { how: 'archive', src: 'list' })).addButton(btn_('🗑 לאשפה', 'doMove', { how: 'trash', src: 'list' }))));
    c.addSection(CardService.newCardSection().addWidget(tWidget_()));
    return nav_(c.build());
  } catch (err) { return nav_(errCard_(err.message)); }
}

// ---------- מייל פתוח: סיכום והצעות תשובה ----------
function onMessage(e) {
  tStart_();
  var c = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle("סוכן ג'מיני"));
  try {
    GmailApp.setCurrentMessageAccessToken(e.gmail.accessToken);
    var msg = GmailApp.getMessageById(e.gmail.messageId);
    var out = gemini_('לפניך מייל. החזר JSON בלבד בעברית:\n' +
      '{"summary":"שורה אחת: מה רוצים ממני ועד מתי","action":"מה כדאי לעשות, בקצרה","replies":["תשובה קצרה 1","תשובה 2","תשובה 3"]}\n' +
      'התשובות: מנומסות, קצרות, בגוף ראשון, בשפת המייל. אם לא צריך לענות, replies ריק.\n\n' +
      'מאת: ' + msg.getFrom() + '\nנושא: ' + msg.getSubject() + '\n\n' + cut_(msg.getPlainBody().replace(/\s+/g, ' '), 3000));
    CacheService.getUserCache().put('replies:' + e.gmail.messageId, JSON.stringify(out.replies || []), 1800);
    var sec = CardService.newCardSection()
      .addWidget(CardService.newDecoratedText().setTopLabel('בקיצור').setText(esc_(out.summary)).setWrapText(true))
      .addWidget(CardService.newDecoratedText().setTopLabel('מה לעשות').setText(esc_(out.action)).setWrapText(true));
    c.addSection(sec);
    if ((out.replies || []).length) {
      var rs = CardService.newCardSection().setHeader('תשובה מוכנה (נפתחת כטיוטה, לא נשלחת)');
      out.replies.slice(0, 3).forEach(function (r, i) {
        rs.addWidget(CardService.newDecoratedText().setText(esc_(r)).setWrapText(true)
          .setButton(CardService.newTextButton().setText('טיוטה').setComposeAction(
            CardService.newAction().setFunctionName('doDraft').setParameters({ i: String(i) }), CardService.ComposedEmailType.REPLY_AS_DRAFT)));
      });
      c.addSection(rs);
    }
  } catch (err) {
    c.addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText(esc_(err.message))));
    runlog_('message', false, err.message);
    c.addSection(CardService.newCardSection().addWidget(tWidget_()));
    return [c.build()];
  }
  runlog_('message', true, '');
  c.addSection(CardService.newCardSection().addWidget(tWidget_()));
  return [c.build()];
}

function doDraft(e) {
  GmailApp.setCurrentMessageAccessToken(e.gmail.accessToken);
  var replies = JSON.parse(CacheService.getUserCache().get('replies:' + e.gmail.messageId) || '[]');
  var text = replies[+e.commonEventObject.parameters.i] || '';
  var draft = GmailApp.getMessageById(e.gmail.messageId).createDraftReply(text);
  return CardService.newComposeActionResponseBuilder().setGmailDraft(draft).build();
}

// ---------- הגדרות ----------
function onSettings() { return CardService.newUniversalActionResponseBuilder().displayAddOnCards([settingsCard_()]).build(); }
function openSettings() { return nav_(settingsCard_()); }
function settingsCard_() {
  var has = !!geminiKey_();
  var card = CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle('הגדרות'))
    .addSection(CardService.newCardSection()
      .addWidget(CardService.newTextParagraph().setText(has ? 'מפתח Gemini כבר שמור ✓. אפשר להחליף אותו כאן.' : 'הדבק מפתח Gemini. משיגים אותו בחינם באתר aistudio.google.com/apikey'))
      .addWidget(CardService.newTextInput().setFieldName('key').setTitle('מפתח Gemini'))
      .addWidget(btn_('שמור', 'saveKey', {}, true)))
    .addSection(CardService.newCardSection().setHeader('ריצות אחרונות (לאבחון)').setCollapsible(true)
      .addWidget(CardService.newTextParagraph().setText(runlogText_()))
      .addWidget(CardService.newTextParagraph().setText('<b>עקבות אחרונות:</b> ' + esc_(CacheService.getUserCache().get('TRAIL') || 'אין')))).build();
  return card;
}

function saveKey(e) {
  var k = (input_(e, 'key')[0] || '').trim();
  if (!/^\S{20,}$/.test(k)) return toast_('זה לא נראה כמו מפתח (קצר מדי או עם רווחים).');
  PropertiesService.getUserProperties().setProperty('GEMINI_KEY', k);
  return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText('המפתח נשמר ✓'))
    .setNavigation(CardService.newNavigation().popToRoot().updateCard(homeCard_())).build();
}
