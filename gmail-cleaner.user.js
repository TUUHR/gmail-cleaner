// ==UserScript==
// @name         Gmail Cleaner (Gemini)
// @namespace    https://github.com/TUUHR/gmail-cleaner
// @version      1.1
// @updateURL    https://raw.githubusercontent.com/TUUHR/gmail-cleaner/master/gmail-cleaner.user.js
// @downloadURL  https://raw.githubusercontent.com/TUUHR/gmail-cleaner/master/gmail-cleaner.user.js
// @description  כפתור ב-Gmail: Gemini ממליץ אילו מיילים מיותרים ומעביר לאשפה בלחיצה
// @match        https://mail.google.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(function () {
// מנקה דואר נכנס עם Gemini (03/12/2026). רץ רק ב-mail.google.com.
// כפתור "🧹 ניקוי" → קורא את השורות שבדף (שולח, נושא, תקציר) → Gemini ממליץ מה מיותר →
// חלון עם תיבות סימון לפי שולח → "העבר לאשפה" מסמן את השורות ב-Gmail ולוחץ על כפתור המחיקה שלו.
// אשפה = ניתן לשחזור 30 יום. שום דבר לא נמחק בלי לחיצה של המשתמש.
const KEY = localStorage.getItem('tm-gemini-key') || (() => { const k = (prompt('הדבק מפתח Gemini API (נשמר רק בדפדפן שלך):') || '').trim(); if (k) localStorage.setItem('tm-gemini-key', k); return k; })();
const MODELS = ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
const _fetch = window.fetch.bind(window);

function rows() {
  return [...document.querySelectorAll('div[role=main] tr.zA')].filter(r => r.offsetParent);
}
function rowInfo(r, i) {
  const s = r.querySelector('.yW span[email]');
  return {
    i,
    from: s ? (s.getAttribute('name') || '') + ' <' + s.getAttribute('email') + '>' : (r.querySelector('.yW') || {}).textContent || '',
    email: s ? s.getAttribute('email') : '',
    subject: (r.querySelector('.bog') || {}).textContent || '',
    snippet: ((r.querySelector('.y2') || {}).textContent || '').slice(0, 140),
    unread: r.classList.contains('zE'),
  };
}

async function ask(list) {
  const prompt = 'אתה עוזר לנקות תיבת דואר. לפניך רשימת מיילים (מספר, שולח, נושא, תקציר).\n' +
    'סמן אילו מיותרים: פרסומות, ניוזלטרים, התראות אוטומטיות ישנות, ספאם. אל תסמן מיילים אישיים, חשבוניות, אבטחה, קודי אימות מהיום, או עבודה.\n' +
    'החזר JSON בלבד: {"groups":[{"sender":"...","reason":"משפט קצר בעברית","ids":[מספרים],"unsubscribe":true/false}]}\n' +
    'קבץ לפי שולח. unsubscribe=true אם כדאי להסיר את השולח מרשימת התפוצה.\n\n' +
    list.map(m => `${m.i}. ${m.from} | ${m.subject} | ${m.snippet}`).join('\n');
  let last;
  for (let round = 0; round < 4; round++) {
  if (round) await new Promise(r => setTimeout(r, 2500 * round));
  for (const model of MODELS) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 20000);
      const res = await _fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
        signal: ctl.signal,
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
      });
      clearTimeout(tm);
      if (!res.ok) { last = model + ': ' + res.status; continue; }
      const j = await res.json();
      return JSON.parse(j.candidates[0].content.parts[0].text).groups || [];
    } catch (e) { last = model + ': ' + e.message; }
  }
  }
  throw new Error('השרתים של Gemini עמוסים, נסה שוב בעוד דקה (' + (last || '') + ')');
}

function el(tag, css, text) { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }
function fire(t) { for (const ev of ['mousedown', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true, view: window })); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function trash(rowEls) {
  // ביטול סימונים קיימים, ואז סימון השורות שנבחרו
  for (const r of rows()) { const c = r.querySelector('[role=checkbox]'); if (c && c.getAttribute('aria-checked') === 'true') fire(c); }
  for (const r of rowEls) { const c = r.querySelector('[role=checkbox]'); if (c && c.getAttribute('aria-checked') !== 'true') { fire(c); await sleep(40); } }
  await sleep(300);
  const btn = [...document.querySelectorAll('[gh=tm] [act="10"], div[act="10"]')].find(b => b.getClientRects().length);
  if (!btn) throw new Error('לא נמצא כפתור המחיקה של Gmail');
  fire(btn);
}

function panel() {
  let p = document.getElementById('tm-clean');
  if (p) p.remove();
  p = el('div', 'position:fixed;top:70px;left:20px;width:440px;max-height:75vh;overflow:auto;z-index:99999;background:#fff;color:#202124;border:1px solid #dadce0;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.2);padding:14px;font:14px Segoe UI,Arial;direction:rtl');
  p.id = 'tm-clean';
  document.body.appendChild(p);
  return p;
}

async function start() {
  const rs = rows();
  const p = panel();
  const close = el('button', 'float:left;border:0;background:none;font-size:18px;cursor:pointer', '✕');
  close.onclick = () => p.remove();
  p.append(close, el('div', 'font-weight:bold;font-size:16px;margin-bottom:8px', '🧹 ניקוי דואר נכנס'));
  if (!rs.length) { p.append(el('div', '', 'אין מיילים בדף הזה. פתח את הדואר הנכנס.')); return; }
  const status = el('div', 'color:#5f6368', `Gemini בודק ${rs.length} מיילים שבדף…`);
  p.append(status);
  const list = rs.map(rowInfo);
  let groups;
  try { groups = await ask(list); } catch (e) { status.textContent = 'שגיאה: ' + e.message; return; }
  groups = groups.filter(g => (g.ids || []).some(i => rs[i]));
  if (!groups.length) { status.textContent = 'לא נמצאו מיילים מיותרים בדף הזה 👍'; return; }
  status.textContent = 'המלצות (סמן מה להעביר לאשפה — אפשר לשחזר 30 יום):';
  const boxes = [];
  for (const g of groups) {
    const ids = g.ids.filter(i => rs[i]);
    const box = el('label', 'display:block;border-top:1px solid #eee;padding:8px 0;cursor:pointer');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.style.marginLeft = '6px';
    box.append(cb, el('b', '', `${g.sender} (${ids.length})`));
    box.append(el('div', 'color:#5f6368;font-size:12px;margin-right:22px', g.reason + (g.unsubscribe ? ' · מומלץ לבטל הרשמה' : '')));
    const subj = el('div', 'font-size:12px;margin-right:22px;color:#3c4043');
    subj.textContent = ids.slice(0, 3).map(i => '• ' + list[i].subject).join('\n');
    subj.style.whiteSpace = 'pre-line';
    box.append(subj);
    p.append(box);
    boxes.push({ cb, ids });
  }
  const go = el('button', 'margin-top:10px;width:100%;padding:8px;border:0;border-radius:8px;background:#d93025;color:#fff;font-weight:bold;cursor:pointer', 'העבר לאשפה את המסומנים');
  go.onclick = async () => {
    const chosen = boxes.filter(b => b.cb.checked).flatMap(b => b.ids.map(i => rs[i]));
    if (!chosen.length) return;
    if (!confirm(`להעביר ${chosen.length} מיילים לאשפה?`)) return;
    go.disabled = true; go.textContent = 'מעביר…';
    try { await trash(chosen); go.textContent = `הועברו ${chosen.length} לאשפה ✓`; }
    catch (e) { go.textContent = 'שגיאה: ' + e.message; go.disabled = false; }
  };
  p.append(go);
}

function addButton() {
  if (document.getElementById('tm-clean-btn') || !document.body) return;
  const b = el('button', 'position:fixed;bottom:130px;left:20px;z-index:99998;padding:8px 14px;border:0;border-radius:20px;background:#1a73e8;color:#fff;font:bold 14px Segoe UI,Arial;box-shadow:0 2px 6px rgba(0,0,0,.3);cursor:pointer', '🧹 ניקוי');
  b.id = 'tm-clean-btn';
  b.title = 'Gemini ימליץ אילו מיילים בדף מיותרים';
  b.onclick = start;
  document.body.appendChild(b);
}
setInterval(addButton, 2000);
})();
