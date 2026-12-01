/**
 * Việc hằng ngày — backend Google Apps Script.
 * Google Sheet làm database: sheet "Tasks" và "Notes" (tạo bằng setup()).
 * Mọi ngày lưu dạng TEXT "yyyy-MM-dd" để Sheets không tự đổi kiểu / lệch múi giờ.
 */

const TZ = 'Asia/Ho_Chi_Minh';
const SHEET_TASKS = 'Tasks';
const SHEET_NOTES = 'Notes';
const TASK_HEADERS = ['id', 'content', 'date', 'status', 'origin_date', 'carried_count', 'created_at', 'done_at'];
const NOTE_HEADERS = ['date', 'note', 'updated_at'];
const STATUSES = ['open', 'done', 'dropped'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const MAX_CONTENT = 2000;
const MAX_NOTE = 50000;
const MAX_BATCH = 200;
/* ======================= API (giao diện ở GitHub Pages gọi tới) ======================= */
// Web app deploy ở chế độ "Bất kỳ ai" nên MỌI yêu cầu phải kèm khoá bí mật (Script Properties: API_KEY).

/** Chạy 1 lần trong trình soạn Apps Script: tạo khoá bí mật mới (chạy lại = đổi khoá, các máy phải nhập lại). */
function createApiKey() {
  const key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_KEY', key);
  console.log('Khoá bí mật mới (copy để nhập vào app): ' + key);
  return key;
}

function doGet() {
  // Không trả dữ liệu ở đây — chỉ để kiểm tra link còn sống.
  return json_({ ok: true, app: 'Việc hằng ngày API' });
}

function doPost(e) {
  const api = { ping: () => 'pong', getDay, getMonthSummary, addTasks, updateTask, carryOver, deleteTask, getOverdue, saveNote };
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkKey_(req.key);
    if (!Object.prototype.hasOwnProperty.call(api, req.fn)) throw new Error('Hàm không hợp lệ');
    return json_({ ok: true, result: api[req.fn].apply(null, Array.isArray(req.args) ? req.args : []) });
  } catch (err) {
    return json_({ ok: false, error: err.message, auth: err.name === 'AuthError' });
  }
}

function checkKey_(key) {
  const real = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!real) throw authError_('Server chưa có khoá — chạy createApiKey() trong Apps Script');
  if (typeof key !== 'string' || key.length !== real.length) throw authError_('Sai khoá bí mật');
  let diff = 0; // so sánh không dừng sớm
  for (let i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ key.charCodeAt(i);
  if (diff) throw authError_('Sai khoá bí mật');
}

function authError_(msg) {
  const e = new Error(msg);
  e.name = 'AuthError';
  return e;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Chạy 1 lần từ trình soạn Apps Script: tạo sheet, header, định dạng Plain text. Chạy lại không mất dữ liệu. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  ensureSheet_(ss, SHEET_TASKS, TASK_HEADERS);
  ensureSheet_(ss, SHEET_NOTES, NOTE_HEADERS);
  return 'OK';
}

/* ======================= Hàm dữ liệu (gọi qua doPost) ======================= */

/** Task (open + done) của 1 ngày, ghi chú và thống kê ngày/tuần. */
function getDay(date) {
  date = checkDate_(date);
  const all = readTasks_();
  return {
    date: date,
    tasks: sortTasks_(all.filter(t => t.date === date && t.status !== 'dropped')),
    note: readNote_(date),
    stats: stats_(all, date)
  };
}

/** Tóm tắt tháng cho lịch: { month, days: { 'yyyy-MM-dd': { open, done, note } } }. */
function getMonthSummary(month) {
  if (typeof month !== 'string' || !MONTH_RE.test(month)) throw new Error('Tháng không hợp lệ (yyyy-MM)');
  const prefix = month + '-';
  const days = {};
  const day = d => days[d] || (days[d] = { open: 0, done: 0, note: false });
  readTasks_().forEach(t => {
    if (t.date.indexOf(prefix) !== 0) return;
    if (t.status === 'open') day(t.date).open++;
    else if (t.status === 'done') day(t.date).done++;
  });
  readNotes_().forEach(n => {
    if (n.date.indexOf(prefix) === 0 && n.note.trim()) day(n.date).note = true;
  });
  return { month: month, days: days };
}

/**
 * Thêm nhiều task. items: [{ id, content, date }] (id do client sinh để optimistic UI + gửi lại không bị trùng).
 * Có thể kèm status/origin_date/carried_count/created_at/done_at để khôi phục task vừa xoá (Hoàn tác).
 */
function addTasks(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH) throw new Error('Danh sách task không hợp lệ');
  const now = now_();
  const clean = items.map(it => {
    if (!it || typeof it !== 'object') throw new Error('Task không hợp lệ');
    const date = checkDate_(it.date);
    const status = it.status == null ? 'open' : checkStatus_(it.status);
    return {
      id: checkId_(it.id),
      content: checkContent_(it.content),
      date: date,
      status: status,
      origin_date: it.origin_date == null || it.origin_date === '' ? date : checkDate_(it.origin_date),
      carried_count: it.carried_count == null ? 0 : checkCount_(it.carried_count),
      created_at: it.created_at ? checkStamp_(it.created_at) : now,
      done_at: status === 'done' ? (it.done_at ? checkStamp_(it.done_at) : now) : ''
    };
  });
  return withLock_(() => {
    const sh = sheet_(SHEET_TASKS);
    const ids = new Set(readCol_(sh, 1));
    const fresh = clean.filter(t => !ids.has(t.id) && ids.add(t.id)); // bỏ id đã có (gửi lại sau lỗi mạng)
    if (fresh.length) appendRows_(sh, fresh.map(taskToRow_));
    return { tasks: clean };
  });
}

/**
 * Cập nhật 1 hoặc nhiều task. id: string | string[]. patch: { content?, date?, status? }.
 * Đổi date => carried_count + 1, giữ nguyên origin_date. Đổi status => cập nhật done_at.
 */
function updateTask(id, patch) {
  const ids = (Array.isArray(id) ? id : [id]).map(checkId_);
  if (!ids.length || ids.length > MAX_BATCH) throw new Error('Danh sách id không hợp lệ');
  if (!patch || typeof patch !== 'object') throw new Error('Thiếu nội dung cập nhật');
  const p = {};
  if ('content' in patch) p.content = checkContent_(patch.content);
  if ('date' in patch) p.date = checkDate_(patch.date);
  if ('status' in patch) p.status = checkStatus_(patch.status);
  if (!Object.keys(p).length) throw new Error('Không có gì để cập nhật');

  return withLock_(() => {
    const want = new Set(ids);
    const now = now_();
    const out = patchTasks_(t => {
      if (!want.has(t.id)) return false;
      if (p.content != null) t.content = p.content;
      if (p.date && p.date !== t.date) moveTo_(t, p.date);
      if (p.status && p.status !== t.status) {
        t.status = p.status;
        t.done_at = p.status === 'done' ? now : '';
      }
      return true;
    });
    if (!out.length) throw new Error('Không tìm thấy task');
    return { tasks: out };
  });
}

/** Tự dời mọi task còn open có date < hôm nay sang hôm nay (carried_count + 1, giữ origin_date). Gọi khi mở app. */
function carryOver() {
  const today = today_();
  return withLock_(() => ({
    today: today,
    tasks: patchTasks_(t => {
      if (t.status !== 'open' || !t.date || t.date >= today) return false;
      moveTo_(t, today);
      return true;
    })
  }));
}

/** Xoá hẳn 1 task (idempotent). */
function deleteTask(id) {
  id = checkId_(id);
  return withLock_(() => {
    const sh = sheet_(SHEET_TASKS);
    const i = readCol_(sh, 1).indexOf(id);
    if (i >= 0) sh.deleteRow(i + 2);
    return { id: id, deleted: i >= 0 };
  });
}

/** Task còn open có date < hôm nay. */
function getOverdue() {
  const today = today_();
  return {
    today: today,
    tasks: sortTasks_(readTasks_().filter(t => t.status === 'open' && t.date && t.date < today))
  };
}

/** Lưu ghi chú của 1 ngày (mỗi ngày 1 dòng, upsert). */
function saveNote(date, text) {
  date = checkDate_(date);
  if (typeof text !== 'string') throw new Error('Ghi chú không hợp lệ');
  if (text.length > MAX_NOTE) throw new Error('Ghi chú quá dài (tối đa ' + MAX_NOTE + ' ký tự)');
  return withLock_(() => {
    const sh = sheet_(SHEET_NOTES);
    const i = readCol_(sh, 1).indexOf(date);
    const now = now_();
    const row = [date, safeText_(text), now];
    if (i >= 0) sh.getRange(i + 2, 1, 1, NOTE_HEADERS.length).setValues([row]);
    else appendRows_(sh, [row]);
    return { date: date, updated_at: now };
  });
}

/* ======================= Nhắc qua Telegram ======================= */
// Cài đặt: xem HUONG_DAN.md mục "Nhắc qua Telegram". Token lưu ở Script Properties (TELEGRAM_TOKEN), KHÔNG ghi vào code.

const REMIND_TIMES = ['09:00', '14:00', '17:30']; // giờ nhắc mỗi ngày; đổi xong chạy lại setupReminders()
const RED_AFTER = 2; // tồn từ 2 ngày: 🟥, 1 ngày: 🟨 (khớp với App.html)
const PIN_AFTER = 3; // tồn từ 3 ngày: mục "Phải làm trước" (khớp với App.html)
const DOW_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const APP_URL = 'https://lamtran-dotcom.github.io/viec-hang-ngay/'; // link GitHub Pages của app, dùng cho nút "Mở app" trong tin nhắc

/** Nhắn /start cho bot trước, rồi chạy hàm này để lưu chat id của bạn. */
function linkTelegram() {
  const msgs = tg_('getUpdates', {}).filter(u => u.message && u.message.chat && u.message.chat.type === 'private');
  if (!msgs.length) throw new Error('Bot chưa nhận tin nhắn nào. Mở Telegram, nhắn /start cho bot rồi chạy lại.');
  const chat = msgs[msgs.length - 1].message.chat;
  PropertiesService.getScriptProperties().setProperty('TELEGRAM_CHAT_ID', String(chat.id));
  tgSend_('✅ Đã kết nối app <b>Việc hằng ngày</b>. Sau khi chạy setupReminders(), bot sẽ nhắc task chưa xong lúc ' + REMIND_TIMES.join(', ') + '.');
  return 'Đã kết nối với ' + (chat.first_name || chat.username || '') + ' (chat id ' + chat.id + ')';
}

/** Tạo trigger nhắc hằng ngày theo REMIND_TIMES (chạy lại không bị trùng). */
function setupReminders() {
  stopReminders();
  REMIND_TIMES.forEach(s => {
    const hm = s.split(':').map(Number);
    ScriptApp.newTrigger('sendReminder').timeBased().atHour(hm[0]).nearMinute(hm[1]).everyDays(1).inTimezone(TZ).create();
  });
  return 'Đã đặt nhắc lúc ' + REMIND_TIMES.join(', ') + ' (Apps Script có thể lệch ±15 phút)';
}

/** Tắt toàn bộ nhắc. */
function stopReminders() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'sendReminder')
    .forEach(t => ScriptApp.deleteTrigger(t));
  return 'Đã tắt nhắc';
}

/** Trigger gọi hàm này. Tự dời task tồn sang hôm nay rồi gửi danh sách task chưa xong; không còn task thì không gửi. */
function sendReminder() {
  if (!PropertiesService.getScriptProperties().getProperty('TELEGRAM_CHAT_ID')) return 'Chưa kết nối Telegram — chạy linkTelegram()';
  carryOver();
  const today = today_();
  const open = sortTasks_(readTasks_().filter(t => t.status === 'open' && t.date === today));
  if (!open.length) return 'Không còn task chưa xong, không gửi';
  tgSend_(reminderText_(open, today));
  return 'Đã gửi nhắc ' + open.length + ' task';
}

function reminderText_(open, today) {
  const MAX_ITEMS = 25;
  const late = t => t.origin_date && t.origin_date < today
    ? Math.round((new Date(today + 'T00:00:00Z') - new Date(t.origin_date + 'T00:00:00Z')) / 864e5) : 0;
  const pinned = open.filter(t => late(t) >= PIN_AFTER);
  const rest = open.filter(t => late(t) < PIN_AFTER).sort((a, b) => late(b) - late(a)); // task tồn lên trước
  const out = [
    '<b>⏰ ' + DOW_VI[dow_(today)] + ', ' + today.slice(8, 10) + '/' + today.slice(5, 7) + '</b>',
    'Còn <b>' + open.length + '</b> task chưa xong'
  ];
  let n = 0;
  // Mỗi task: "số. nội dung", dòng dưới ghi số ngày tồn; các task cách nhau 1 dòng trống
  const section = (title, list) => {
    const take = list.slice(0, MAX_ITEMS - n);
    if (!take.length) return;
    out.push('', '<b>' + title + '</b>');
    take.forEach(t => {
      const d = late(t);
      const text = t.content.length > 120 ? t.content.slice(0, 120) + '…' : t.content;
      out.push('', '<b>' + (++n) + '.</b> ' + htmlEsc_(text));
      if (d) out.push('      ' + (d >= RED_AFTER ? '🟥' : '🟨') + ' <i>tồn ' + d + ' ngày</i>');
    });
  };
  section('📌 PHẢI LÀM TRƯỚC', pinned);
  section('📝 VIỆC HÔM NAY', rest);
  if (open.length > n) out.push('', '… và ' + (open.length - n) + ' task nữa');
  if (APP_URL) out.push('', '<a href="' + APP_URL + '">👉 Mở app</a>');
  return out.join('\n');
}

function tg_(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  if (!token) throw new Error('Chưa có TELEGRAM_TOKEN trong Script Properties (Project Settings › Script Properties)');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  let body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e) { /* không phải JSON */ }
  if (!body.ok) throw new Error('Telegram báo lỗi: ' + (body.description || 'HTTP ' + res.getResponseCode())); // không in token
  return body.result;
}

function tgSend_(html) {
  const chatId = PropertiesService.getScriptProperties().getProperty('TELEGRAM_CHAT_ID');
  if (!chatId) throw new Error('Chưa kết nối Telegram — chạy linkTelegram()');
  return tg_('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true });
}

function htmlEsc_(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ======================= Helpers ======================= */

function ensureSheet_(ss, name, headers) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@'); // Plain text
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function sheet_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('Chưa có sheet "' + name + '" — hãy chạy setup() trước');
  return sh;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Hệ thống đang bận, thử lại sau');
  try {
    const r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    lock.releaseLock();
  }
}

function readRows_(sh, ncol) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, ncol).getValues() : [];
}

function readCol_(sh, col) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, col, n, 1).getValues().map(r => cell_(r[0])) : [];
}

function appendRows_(sh, rows) {
  const start = sh.getLastRow() + 1;
  const need = start + rows.length - 1 - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need + 100);
  const rg = sh.getRange(start, 1, rows.length, rows[0].length);
  rg.setNumberFormat('@'); // đặt Plain text trước khi ghi để ngày không bị đổi kiểu
  rg.setValues(rows);
}

/**
 * Sửa các task mà fn(t) trả về true, rồi ghi 1 lần cho cả khối dòng bị ảnh hưởng.
 * Dòng không đổi trong khối được ghi lại qua taskToRow_ để giữ dấu ' chống công thức.
 */
function patchTasks_(fn) {
  const sh = sheet_(SHEET_TASKS);
  const n = TASK_HEADERS.length;
  const rows = readRows_(sh, n);
  const changed = new Map();
  rows.forEach((r, i) => {
    const t = rowToTask_(r);
    if (t.id && fn(t)) changed.set(i, t);
  });
  if (!changed.size) return [];
  const idx = Array.from(changed.keys());
  const lo = idx[0], hi = idx[idx.length - 1];
  const block = [];
  for (let i = lo; i <= hi; i++) {
    const t = changed.get(i) || (cell_(rows[i][0]) ? rowToTask_(rows[i]) : null);
    block.push(t ? taskToRow_(t) : rows[i]);
  }
  sh.getRange(lo + 2, 1, block.length, n).setValues(block);
  return Array.from(changed.values());
}

function moveTo_(t, date) {
  if (!t.origin_date) t.origin_date = t.date;
  t.date = date;
  t.carried_count++;
}

function readTasks_() {
  return readRows_(sheet_(SHEET_TASKS), TASK_HEADERS.length).map(rowToTask_).filter(t => t.id);
}

function readNotes_() {
  return readRows_(sheet_(SHEET_NOTES), 2).map(r => ({ date: cell_(r[0]), note: unsafeText_(cell_(r[1])) }));
}

function readNote_(date) {
  const n = readNotes_().filter(x => x.date === date)[0];
  return n ? n.note : '';
}

function rowToTask_(r) {
  return {
    id: cell_(r[0]),
    content: unsafeText_(cell_(r[1])),
    date: cell_(r[2]),
    status: cell_(r[3]) || 'open',
    origin_date: cell_(r[4]),
    carried_count: Number(r[5]) || 0,
    created_at: cell_(r[6]),
    done_at: cell_(r[7])
  };
}

function taskToRow_(t) {
  return [t.id, safeText_(t.content), t.date, t.status, t.origin_date, String(t.carried_count), t.created_at, t.done_at];
}

function sortTasks_(list) {
  return list.sort((a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1);
}

/** Thống kê ngày & tuần (T2–CN). "Bị dời" = task có ngày gốc trong khoảng nhưng đã bị dời sang ngày khác. */
function stats_(all, date) {
  const mon = addDays_(date, -((dow_(date) + 6) % 7));
  const sun = addDays_(mon, 6);
  const count = (a, b) => {
    const s = { done: 0, open: 0, carried: 0 };
    all.forEach(t => {
      if (t.date >= a && t.date <= b) {
        if (t.status === 'done') s.done++;
        else if (t.status === 'open') s.open++;
      }
      if (t.carried_count > 0 && t.origin_date >= a && t.origin_date <= b && t.date !== t.origin_date) s.carried++;
    });
    return s;
  };
  const week = count(mon, sun);
  week.from = mon;
  week.to = sun;
  return { day: count(date, date), week: week };
}

// Ngày dạng chuỗi, tính bằng UTC để không phụ thuộc múi giờ máy chủ.
function addDays_(s, n) {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dow_(s) {
  return new Date(s + 'T00:00:00Z').getUTCDay();
}

function today_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function now_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

/** Ô có thể bị người dùng sửa tay thành kiểu Date — đưa về chuỗi. */
function cell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return v == null ? '' : String(v);
}

// Chặn Sheets hiểu nội dung bắt đầu bằng = + - @ là công thức.
function safeText_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function unsafeText_(s) {
  return s.replace(/^'(?=[=+\-@])/, '');
}

/* ======================= Validate ======================= */

function checkDate_(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw new Error('Ngày không hợp lệ (yyyy-MM-dd)');
  const d = new Date(v + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== v) throw new Error('Ngày không tồn tại: ' + v);
  return v;
}

function checkId_(v) {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new Error('id không hợp lệ');
  return v;
}

function checkContent_(v) {
  if (typeof v !== 'string') throw new Error('Nội dung task không hợp lệ');
  v = v.trim();
  if (!v) throw new Error('Nội dung task trống');
  if (v.length > MAX_CONTENT) throw new Error('Task quá dài (tối đa ' + MAX_CONTENT + ' ký tự)');
  return v;
}

function checkStatus_(v) {
  if (STATUSES.indexOf(v) < 0) throw new Error('Trạng thái không hợp lệ');
  return v;
}

function checkCount_(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error('carried_count không hợp lệ');
  return n;
}

function checkStamp_(v) {
  if (typeof v !== 'string' || !STAMP_RE.test(v)) throw new Error('Thời điểm không hợp lệ');
  return v;
}
