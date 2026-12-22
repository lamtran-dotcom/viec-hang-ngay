(function () {
  'use strict';

  /* ================= Tiện ích ================= */
  const TZ = 'Asia/Ho_Chi_Minh';
  const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pad = n => String(n).padStart(2, '0');
  const errMsg = e => (e && e.message) || String(e);

  // Ngày giờ luôn tính theo Asia/Ho_Chi_Minh dù điện thoại đặt múi giờ nào. Ngày = chuỗi yyyy-MM-dd.
  const fmtNow = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  function nowParts() { const p = {}; fmtNow.formatToParts(new Date()).forEach(x => { p[x.type] = x.value; }); return p; }
  function todayStr() { const p = nowParts(); return p.year + '-' + p.month + '-' + p.day; }
  function nowStamp() { const p = nowParts(); return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second; }
  const toD = s => new Date(s + 'T00:00:00Z');
  const fromD = d => d.toISOString().slice(0, 10);
  function addDays(s, n) { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return fromD(d); }
  const dow = s => toD(s).getUTCDay();
  const monthOf = s => s.slice(0, 7);
  function validDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = toD(s);
    return !isNaN(d) && fromD(d) === s;
  }
  function short(s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + (s.slice(0, 4) !== S.today.slice(0, 4) ? '/' + s.slice(0, 4) : ''); }
  function label(s) {
    const t = S.today;
    const rel = s === t ? 'Hôm nay' : s === addDays(t, 1) ? 'Ngày mai' : s === addDays(t, -1) ? 'Hôm qua' : '';
    return (rel ? rel + ' · ' : '') + DOW[dow(s)] + ', ' + short(s);
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /* ================= Cú pháp ngày nhanh: @mai @mốt @t2..@t7 @cn @dd/mm[/yyyy] ================= */
  function resolveToken(tok, today) {
    tok = tok.toLowerCase();
    if (tok === 'mai') return addDays(today, 1);
    if (tok === 'mốt' || tok === 'mot') return addDays(today, 2);
    const wd = tok === 'cn' ? 0 : /^t[2-7]$/.test(tok) ? Number(tok[1]) - 1 : -1;
    if (wd >= 0) return addDays(today, ((wd - dow(today) + 7) % 7) || 7); // thứ gần nhất SẮP TỚI (không tính hôm nay)
    const m = tok.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
    if (!m) return null;
    const y0 = Number(today.slice(0, 4));
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : y0;
    const make = yy => yy + '-' + pad(m[2]) + '-' + pad(m[1]);
    let s = make(y);
    if (!m[3] && validDate(s) && s < today) s = make(y + 1); // dd/mm đã qua → năm sau
    return validDate(s) ? s : null;
  }
  function parseLine(line, today) {
    let text = line.normalize('NFC').trim(), date = null, m;
    if ((m = text.match(/(?:^|\s)@(\S+)$/u)) && (date = resolveToken(m[1], today)) && text.slice(0, m.index).trim()) {
      text = text.slice(0, m.index).trim();
    } else if ((m = text.match(/^@(\S+)\s+/u)) && (date = resolveToken(m[1], today))) {
      text = text.slice(m[0].length).trim();
    } else date = null;
    return { content: text, date: date };
  }

  /* ================= Trạng thái ================= */
  const S = {
    today: todayStr(),
    cur: null,            // ngày đang xem
    calMonth: null,       // tháng đang hiện trên lịch
    tab: 'chat',
    tasks: new Map(),     // id -> task
    loaded: new Set(),    // ngày đã tải từ server
    stats: {},
    months: {},           // 'yyyy-MM' -> { 'yyyy-MM-dd': {open, done, note} }
    leaving: new Set(),   // task vừa tick, đang chạy hiệu ứng biến mất
    fresh: new Set(),     // task vừa thêm, chạy hiệu ứng xuất hiện
    showDone: false,
    loadError: false,
    toBottom: true
  };
  const P = new Map();    // id -> số thao tác đang chờ server
  const E = new Set();    // id có thao tác lưu lỗi
  const Q = { chain: Promise.resolve(), failed: [] };
  const busy = id => (P.get(id) || 0) > 0 || E.has(id);
  const pendingCount = () => { let n = 0; P.forEach(v => { n += v; }); return n; };

  /* ================= Gọi server (Apps Script API) ================= */
  // Link API + khoá bí mật lưu riêng trên từng máy (localStorage), KHÔNG nằm trong code công khai.
  const CFG_STORE = 'viec-hang-ngay:config';
  let CFG = null;
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  CFG = lsGet(CFG_STORE);
  function api(fn) {
    const args = Array.prototype.slice.call(arguments, 1);
    if (!CFG) return Promise.reject(new Error('Chưa kết nối Google Sheet'));
    // text/plain để trình duyệt không gửi preflight CORS (Apps Script không trả lời OPTIONS)
    return fetch(CFG.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: CFG.key, fn: fn, args: args }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined }) // 1 yêu cầu treo sẽ chặn cả hàng đợi lưu
      .then(r => {
        if (!r.ok) throw new Error('Lỗi máy chủ (HTTP ' + r.status + ')');
        return r.json().catch(() => { throw new Error('Google trả lời không hợp lệ, thử lại sau'); });
      },
        () => { throw new Error('Không kết nối được (mất mạng?)'); })
      .then(r => {
        if (r.ok) return r.result;
        if (r.auth) openSetup(r.error);
        const e = new Error(r.error);
        e.gone = /^Không tìm thấy task/.test(r.error);
        throw e;
      });
  }

  function openSetup(msg) {
    const box = $('#setupErr');
    if (box) { box.textContent = msg || ''; return; } // đang mở sẵn: giữ nguyên chữ người dùng đang nhập
    S.locked = !CFG; // chưa có cấu hình thì không cho đóng
    openSheet('<div class="sheet-title">Kết nối Google Sheet</div>' +
      '<p class="setup-err" id="setupErr">' + esc(msg || '') + '</p>' +
      '<label class="setup-label">Link API (Apps Script, kết thúc bằng /exec)' +
      '<input class="sheet-input" id="cfgUrl" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(CFG ? CFG.url : '') + '"></label>' +
      '<label class="setup-label">Khoá bí mật' +
      '<input class="sheet-input" id="cfgKey" type="password" autocomplete="off" spellcheck="false" value="' + esc(CFG ? CFG.key : '') + '"></label>' +
      '<div class="sheet-row">' + (CFG ? '<button class="btn" data-a="close">Huỷ</button>' : '') +
      '<button class="btn primary" data-a="save">Kết nối</button></div>', null, a => {
      if (a !== 'save') return;
      const url = $('#cfgUrl').value.trim(), key = $('#cfgKey').value.trim(), err = $('#setupErr');
      if (!/^https:\/\/script\.google\.com\/[^\s]+\/exec$/.test(url)) { err.textContent = 'Link phải có dạng https://script.google.com/…/exec'; return; }
      if (key.length < 16) { err.textContent = 'Khoá bí mật chưa đúng'; return; }
      const prev = CFG;
      CFG = { url: url, key: key };
      err.textContent = 'Đang kiểm tra…';
      api('ping').then(() => {
        localStorage.setItem(CFG_STORE, JSON.stringify(CFG));
        S.locked = false;
        closeSheet();
        toast('Đã kết nối');
        if (!prev || prev.url !== url) { // sang Sheet khác: bỏ dữ liệu cũ đang hiện
          S.tasks.clear(); S.loaded.clear(); S.stats = {}; S.months = {};
          localStorage.removeItem(CACHE_STORE);
        }
        retryAll();
        boot();
      }, e => {
        CFG = prev;
        const box = $('#setupErr');
        if (box) box.textContent = errMsg(e);
      });
    });
  }
  function mergeTask(t) { if (!busy(t.id)) S.tasks.set(t.id, t); }

  function loadDay(date, force) {
    if (S.loaded.has(date) && !force) return Promise.resolve();
    return api('getDay', date).then(r => {
      S.tasks.forEach((t, id) => { if (t.date === date && !busy(id)) S.tasks.delete(id); });
      r.tasks.forEach(mergeTask);
      S.stats[date] = r.stats;
      S.loaded.add(date);
      S.loadError = false;
    });
  }
  function loadMonth(ym, force) {
    if (S.months[ym] && !force) return Promise.resolve();
    return api('getMonthSummary', ym).then(r => { S.months[ym] = r.days; });
  }
  // Tự dời task open của các ngày trước sang hôm nay. Lỗi thì bỏ qua, lần mở app sau sẽ thử lại.
  function carryOver() {
    return api('carryOver').then(r => {
      r.tasks.forEach(mergeTask);
      if (r.tasks.length) toast('Đã tự dời ' + r.tasks.length + ' task tồn sang hôm nay');
    }, () => {});
  }

  /* Hàng đợi ghi: chạy tuần tự để tick rồi hoàn tác nhanh không bị đảo thứ tự trên server. */
  // Thao tác chưa lưu được ghi vào localStorage để đóng app / tải lại trang không bị mất. Gửi lại nhiều lần vẫn an toàn (server xử lý theo id).
  const OPS_STORE = 'viec-hang-ngay:pending';
  const readOps = () => lsGet(OPS_STORE) || [];
  function keepOp(op) {
    const ops = readOps();
    if (!ops.some(o => o.k === op.k)) op.saved = lsSet(OPS_STORE, ops.concat({ k: op.k, ids: op.ids, fn: op.fn, args: op.args }));
  }
  function dropOp(op) { lsSet(OPS_STORE, readOps().filter(o => o.k !== op.k)); }

  function enqueue(ids, fn, args) { queueOp({ k: uuid(), ids: ids, fn: fn, args: args }); }
  function queueOp(op) {
    keepOp(op);
    op.ids.forEach(id => P.set(id, (P.get(id) || 0) + 1));
    const dec = id => { const n = (P.get(id) || 1) - 1; if (n > 0) P.set(id, n); else P.delete(id); };
    const fail = () => { op.ids.forEach(id => { dec(id); E.add(id); }); Q.failed.push(op); };
    // Task còn thao tác trước đó bị lỗi thì xếp sau, không gửi vượt lên (vd. tick xong khi task chưa được thêm vào Sheet)
    Q.chain = Q.chain.then(() => op.ids.some(id => E.has(id)) ? fail() : api.apply(null, [op.fn].concat(op.args)).then(r => {
      dropOp(op);
      op.ids.forEach(dec);
      if (r && r.tasks) r.tasks.forEach(t => { if (S.tasks.has(t.id)) mergeTask(t); });
      scheduleRefresh();
    }, err => {
      if (err.gone) { // gửi lại cũng vô ích: bỏ, nếu không sẽ kẹt "chưa lưu" mãi
        dropOp(op);
        op.ids.forEach(id => { dec(id); S.tasks.delete(id); });
        toast('Task này đã bị xoá ở máy khác');
        scheduleRefresh();
        return;
      }
      fail();
      toast('Chưa lưu được: ' + errMsg(err));
    }).then(render));
    render();
  }
  function retryAll() {
    if (!Q.failed.length) return;
    if (pendingCount()) { Q.chain.then(retryAll); return; } // chờ hàng đợi rỗng để giữ đúng thứ tự
    const ops = Q.failed.splice(0), stored = new Set(readOps().map(o => o.k));
    ops.forEach(op => op.ids.forEach(id => E.delete(id)));
    ops.filter(op => !op.saved || stored.has(op.k)).forEach(queueOp); // bỏ thao tác mà tab khác đã lưu hộ
    render();
  }

  let refreshTimer = null;
  function scheduleRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 1500); }
  function refresh() {
    clearTimeout(refreshTimer);
    if (pendingCount()) { scheduleRefresh(); return; }
    Promise.all([loadDay(S.cur, true), loadMonth(S.calMonth, true)]).then(render, () => {});
  }

  /* ================= Thao tác task ================= */
  function send(text) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return;
    S.today = todayStr();
    const base = S.cur, stamp = nowStamp();
    let cut = false;
    const items = lines.map(line => {
      const p = parseLine(line, S.today);
      if (p.content.length > 2000) cut = true;
      return { id: uuid(), content: p.content.slice(0, 2000), date: p.date || base };
    });
    if (cut) toast('Task quá dài, chỉ giữ 2000 ký tự đầu');
    items.forEach(it => {
      S.tasks.set(it.id, { id: it.id, content: it.content, date: it.date, status: 'open', origin_date: it.date, carried_count: 0, created_at: stamp, done_at: '' });
      S.fresh.add(it.id);
    });
    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      enqueue(chunk.map(x => x.id), 'addTasks', [chunk]);
    }
    const others = Array.from(new Set(items.map(x => x.date).filter(d => d !== base)));
    if (others.length) toast('Đã thêm vào ngày ' + others.map(short).join(', '));
    S.toBottom = true;
    render();
  }

  function setStatus(id, status, undoable) {
    const t = S.tasks.get(id);
    if (!t || t.status === status) return;
    const prev = t.status;
    t.status = status;
    t.done_at = status === 'done' ? nowStamp() : '';
    enqueue([id], 'updateTask', [id, { status: status }]);
    if (undoable) {
      toast(status === 'done' ? 'Đã xong ✓' : 'Đã mở lại', {
        label: 'Hoàn tác',
        fn: () => { S.leaving.delete(id); setStatus(id, prev, false); }
      }, 5000);
    }
  }
  function toggle(id) {
    const t = S.tasks.get(id);
    if (!t) return;
    if (t.status === 'done') { setStatus(id, 'open', false); return; }
    S.leaving.add(id);
    setStatus(id, 'done', true);
    setTimeout(() => { S.leaving.delete(id); render(); }, 650);
  }
  function moveTasks(ids, date) {
    ids = ids.filter(id => { const t = S.tasks.get(id); return t && t.date !== date; });
    if (!ids.length) return;
    ids.forEach(id => {
      const t = S.tasks.get(id);
      if (!t.origin_date) t.origin_date = t.date;
      t.date = date;
      t.carried_count = (Number(t.carried_count) || 0) + 1;
    });
    enqueue(ids, 'updateTask', [ids.length === 1 ? ids[0] : ids, { date: date }]);
    toast('Đã dời ' + (ids.length > 1 ? ids.length + ' task ' : '') + 'sang ' + label(date));
  }
  function removeTask(id) {
    const t = S.tasks.get(id);
    if (!t) return;
    const saved = Object.assign({}, t);
    S.tasks.delete(id);
    enqueue([id], 'deleteTask', [id]);
    toast('Đã xoá task', {
      label: 'Hoàn tác',
      fn: () => {
        S.tasks.set(id, saved);
        enqueue([id], 'addTasks', [[{
          id: saved.id, content: saved.content, date: saved.date, status: saved.status, origin_date: saved.origin_date,
          carried_count: saved.carried_count, created_at: saved.created_at, done_at: saved.done_at
        }]]);
      }
    }, 5000);
  }

  /* ================= Điều hướng ================= */
  function go(d) {
    if (!validDate(d)) return;
    S.cur = d;
    S.calMonth = monthOf(d);
    S.showDone = false;
    S.toBottom = true;
    S.loadError = false;
    render();
    Promise.all([loadDay(d), loadMonth(S.calMonth)]).then(render, onLoadError);
  }
  function setCalMonth(delta) {
    const [y, m] = S.calMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    S.calMonth = fromD(d).slice(0, 7);
    render();
    loadMonth(S.calMonth).then(render, onLoadError);
  }
  function onLoadError(e) { S.loadError = true; toast('Không tải được dữ liệu: ' + errMsg(e)); render(); }

  /* ================= Render ================= */
  const app = $('#app'), list = $('#list'), input = $('#input');
  const byCreated = (a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1;
  function dayTasks(d) {
    const out = [];
    S.tasks.forEach(t => { if (t.date === d && t.status !== 'dropped') out.push(t); });
    return out.sort(byCreated);
  }
  const skeleton = n => Array.from({ length: n || 4 }, (_, i) =>
    '<div class="bubble skel" style="width:' + [70, 52, 82, 45][i % 4] + '%"><span class="skel-line"></span></div>').join('');

  const RED_AFTER = 2; // tồn từ 2 ngày trở lên: đỏ; 1 ngày: vàng
  const PIN_AFTER = 3; // tồn từ 3 ngày trở lên: ghim lên khối "Phải làm trước"
  // Số ngày task open đã tồn (tính từ ngày gốc tới hôm nay); 0 = không tồn. Task vừa tick vẫn giữ số ngày để hiệu ứng không nhảy chỗ.
  function lateDays(t) {
    if ((t.status !== 'open' && !S.leaving.has(t.id)) || t.date > S.today || !t.origin_date || t.origin_date >= t.date) return 0;
    return Math.round((toD(S.today) - toD(t.origin_date)) / 864e5);
  }
  const isPinned = t => lateDays(t) >= PIN_AFTER;
  // Đường link trong task bấm được
  function linkify(s) {
    return s.split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/).map((x, i) =>
      i % 2 ? '<a href="' + esc(x) + '" target="_blank" rel="noopener noreferrer">' + esc(x) + '</a>' : esc(x)).join('');
  }
  function bubble(t) {
    const done = t.status === 'done', late = lateDays(t);
    const cls = 'bubble' + (done ? ' is-done' : '') + (S.leaving.has(t.id) ? ' leaving' : '') + (S.fresh.has(t.id) ? ' fresh' : '') +
      (late ? (late >= RED_AFTER ? ' late-red' : ' late-yellow') : '');
    const badge = late
      ? '<span class="badge' + (late >= RED_AFTER ? ' red' : '') + '">Tồn ' + late + ' ngày · từ ' + short(t.origin_date) + '</span>'
      : Number(t.carried_count) > 0 && t.origin_date && t.origin_date !== t.date
        ? '<span class="badge">dời từ ' + short(t.origin_date) + '</span>' : '';
    const state = E.has(t.id) ? '<button class="unsaved" data-act="retry">chưa lưu · Thử lại</button>'
      : P.get(t.id) ? '<span class="saving" title="Đang lưu"></span>' : '';
    const time = ((done && t.done_at) || t.created_at || '').slice(11, 16);
    return '<div class="' + cls + '" data-id="' + esc(t.id) + '">' +
      '<button class="check" data-act="toggle" aria-label="' + (done ? 'Bỏ hoàn thành' : 'Hoàn thành') + '"><span></span></button>' +
      '<div class="body"><div class="text">' + linkify(t.content) + '</div>' +
      '<div class="meta">' + badge + '<span>' + (done ? 'xong ' : '') + time + '</span>' + state + '</div></div>' +
      '<button class="more" data-act="menu" aria-label="Sửa, dời ngày, xoá">⋯</button></div>';
  }

  function render() {
    if (!S.cur) return;
    app.dataset.tab = S.tab;
    document.querySelectorAll('[data-go]').forEach(b => b.classList.toggle('on', b.dataset.go === S.tab));
    renderHeader();
    renderSync();
    renderPinned();
    renderList();
    renderCal();
    renderCalDay();
    renderStats();
    S.fresh.clear();
    saveCache();
  }

  // Nhớ dữ liệu hôm nay để lần mở sau hiện ngay, không phải chờ Google (0,5–10 giây)
  const CACHE_STORE = 'viec-hang-ngay:cache';
  function saveCache() {
    if (!CFG || !S.loaded.has(S.today)) return;
    const ym = monthOf(S.today);
    lsSet(CACHE_STORE, { today: S.today, tasks: dayTasks(S.today), stats: S.stats[S.today], month: S.months[ym] });
  }
  function readCache() {
    const c = lsGet(CACHE_STORE);
    if (!c || c.today !== S.today || S.loaded.has(S.today)) return;
    c.tasks.forEach(mergeTask);
    S.loaded.add(S.today);
    if (c.stats) S.stats[S.today] = c.stats;
    if (c.month) S.months[monthOf(S.today)] = c.month;
  }

  function renderHeader() {
    const openList = dayTasks(S.cur).filter(t => t.status === 'open'), open = openList.length;
    const late = openList.filter(t => lateDays(t)).length;
    $('#dayLabel').textContent = label(S.cur);
    $('#daySub').textContent = !S.loaded.has(S.cur) ? 'Đang tải…'
      : open ? 'Còn ' + open + ' task' + (late ? ' · ' + late + ' task tồn' : '') : 'Không còn task nào';
    if (S.syncing && S.loaded.has(S.cur)) $('#daySub').textContent += ' · đang cập nhật…';
  }

  function renderSync() {
    const el = $('#syncBar'), n = Q.failed.length;
    el.hidden = !n;
    if (n) el.innerHTML = '<span>' + n + ' thay đổi chưa lưu</span><button data-act="retry">Thử lại</button>';
  }

  // Task tồn lâu: ghim riêng ở đầu màn Chat hôm nay, nhắc làm trước
  function renderPinned() {
    const el = $('#pinned');
    const items = S.cur === S.today && S.loaded.has(S.cur) ? dayTasks(S.cur).filter(isPinned) : [];
    el.hidden = !items.length;
    if (!items.length) return;
    el.innerHTML = '<div class="pin-head">📌 Phải làm trước (' + items.length + ') · tồn từ ' + PIN_AFTER + ' ngày</div>' +
      '<div class="pin-list">' + items.map(bubble).join('') + '</div>';
  }

  function renderList() {
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    if (!S.loaded.has(S.cur)) {
      list.innerHTML = S.loadError
        ? '<div class="empty">Không tải được dữ liệu.<br><button class="btn" data-act="reload">Thử lại</button></div>'
        : skeleton(4);
      return;
    }
    const all = dayTasks(S.cur);
    const open = all.filter(t => (t.status === 'open' || S.leaving.has(t.id)) && !(S.cur === S.today && isPinned(t)));
    const done = all.filter(t => t.status === 'done' && !S.leaving.has(t.id));
    let h = '';
    if (done.length) {
      h += '<button class="done-toggle" data-act="showdone" aria-expanded="' + S.showDone + '">' +
        (S.cur === S.today ? 'Đã xong hôm nay' : 'Đã xong ' + short(S.cur)) + ' (' + done.length + ') ' + (S.showDone ? '▴' : '▾') + '</button>';
      if (S.showDone) h += '<div class="done-list">' + done.map(bubble).join('') + '</div>';
    }
    h += open.length ? open.map(bubble).join('')
      : '<div class="empty">' + (done.length ? 'Xong hết rồi 👏' : 'Chưa có task nào.<br>Gõ bên dưới để thêm — mỗi dòng là 1 task.') + '</div>';
    list.innerHTML = h;
    if (S.toBottom || nearBottom) list.scrollTop = list.scrollHeight;
    S.toBottom = false;
  }

  function summary(d) {
    if (S.loaded.has(d)) return { open: dayTasks(d).some(t => t.status === 'open') };
    const m = S.months[monthOf(d)], x = m && m[d];
    return { open: !!(x && x.open) };
  }
  function renderCal() {
    const ym = S.calMonth, first = ym + '-01';
    $('#calTitle').textContent = 'Tháng ' + Number(ym.slice(5)) + ', ' + ym.slice(0, 4);
    const lead = (dow(first) + 6) % 7;
    const [y, m] = ym.split('-').map(Number);
    const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const start = addDays(first, -lead);
    let h = '';
    for (let i = 0; i < Math.ceil((lead + daysIn) / 7) * 7; i++) {
      const d = addDays(start, i), sm = summary(d);
      const cls = 'day' + (monthOf(d) !== ym ? ' out' : '') + (d === S.today ? ' today' : '') + (d === S.cur ? ' sel' : '') + (d < S.today ? ' late' : '');
      h += '<button class="' + cls + '" data-date="' + d + '" aria-label="' + label(d) + '"' + (d === S.cur ? ' aria-current="date"' : '') + '>' +
        '<span>' + Number(d.slice(8)) + '</span><i class="dots">' + (sm.open ? '<b class="dot-open"></b>' : '') + '</i></button>';
    }
    $('#calGrid').innerHTML = h;
  }

  function renderCalDay() {
    const el = $('#calDay');
    let h = '<div class="calday-head"><h3>' + esc(label(S.cur)) + '</h3><button class="btn primary" data-act="addhere">+ Thêm task</button></div>';
    if (!S.loaded.has(S.cur)) h += '<div class="calday-list">' + skeleton(2) + '</div>';
    else {
      const all = dayTasks(S.cur);
      const sorted = all.filter(t => t.status === 'open').concat(all.filter(t => t.status === 'done'));
      h += '<div class="calday-list">' + (sorted.length ? sorted.map(bubble).join('') : '<div class="empty">Chưa có task</div>') + '</div>';
    }
    el.innerHTML = h;
  }

  function renderStats() {
    const all = dayTasks(S.cur), st = S.stats[S.cur];
    const tile = (cls, n, txt) => '<div class="stat ' + cls + '"><b>' + (n == null ? '–' : n) + '</b><span>' + txt + '</span></div>';
    const row = (cap, s) => '<div class="stat-cap">' + cap + '</div><div class="stats-row">' +
      tile('s-done', s.done, 'Đã xong') + tile('s-open', s.open, 'Còn lại') + tile('s-carry', s.carried, 'Bị dời') + '</div>';
    const loaded = S.loaded.has(S.cur);
    $('#stats').innerHTML =
      row('Ngày ' + short(S.cur), {
        done: loaded ? all.filter(t => t.status === 'done').length : null,
        open: loaded ? all.filter(t => t.status === 'open').length : null,
        carried: st ? st.day.carried : null
      }) +
      row(st ? 'Tuần ' + short(st.week.from) + ' – ' + short(st.week.to) : 'Tuần', st ? st.week : {});
  }

  $('#cfgBtn').addEventListener('click', () => openSetup());

  /* ================= Toast ================= */
  function toast(msg, action, ms) {
    const box = $('#toasts');
    if (!action) Array.from(box.children).forEach(x => { if (x.textContent === msg) x.remove(); }); // không chồng thông báo trùng
    while (box.children.length >= 3) box.firstChild.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button type="button">' + esc(action.label) + '</button>' : '');
    const close = () => { clearTimeout(timer); el.remove(); };
    const timer = setTimeout(close, ms || 3000);
    if (action) el.querySelector('button').addEventListener('click', () => { close(); action.fn(); });
    box.appendChild(el);
  }

  /* ================= Sheet / menu ================= */
  const sheetWrap = $('#sheetWrap'), sheet = $('#sheet');
  let sheetFn = null, sheetAt = 0;
  function openSheet(html, pt, fn) {
    sheet.innerHTML = html;
    sheetFn = fn;
    sheetAt = Date.now();
    sheetWrap.hidden = false;
    sheetWrap.classList.toggle('pop', !!pt);
    sheet.classList.toggle('pop', !!pt);
    sheet.style.left = sheet.style.top = '';
    sheet.focus();
    if (pt) {
      const r = sheet.getBoundingClientRect();
      sheet.style.left = Math.max(8, Math.min(pt.x, innerWidth - r.width - 8)) + 'px';
      sheet.style.top = Math.max(8, Math.min(pt.y, innerHeight - r.height - 8)) + 'px';
    }
  }
  function closeSheet() { sheetWrap.hidden = true; sheet.innerHTML = ''; sheetFn = null; }
  sheetWrap.addEventListener('click', e => {
    if (e.target === sheetWrap) { if (Date.now() - sheetAt > 400 && !S.locked) closeSheet(); return; }
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'close') closeSheet();
    else if (sheetFn) sheetFn(b.dataset.a);
  });
  sheet.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target.type === 'date')) {
      const p = sheet.querySelector('.primary');
      if (p) { e.preventDefault(); p.click(); }
    }
  });

  function openMenu(id, pt) {
    const t = S.tasks.get(id);
    if (!t) return;
    const title = t.content.length > 80 ? t.content.slice(0, 80) + '…' : t.content;
    openSheet('<div class="sheet-title">' + esc(title) + '</div>' +
      '<button class="sheet-btn" data-a="edit">Sửa</button>' +
      '<button class="sheet-btn" data-a="copy">Sao chép</button>' +
      (t.status === 'open' && t.date !== addDays(S.today, 1) ? '<button class="sheet-btn" data-a="tomorrow">Dời sang mai</button>' : '') +
      '<button class="sheet-btn" data-a="move">Dời ngày…</button>' +
      (t.status === 'done' ? '<button class="sheet-btn" data-a="reopen">Đánh dấu chưa xong</button>' : '') +
      '<button class="sheet-btn danger" data-a="del">Xoá</button>' +
      (pt ? '' : '<button class="sheet-btn" data-a="close">Huỷ</button>'), pt, a => {
      closeSheet();
      if (a === 'edit') editTask(id);
      else if (a === 'copy') navigator.clipboard.writeText(t.content).then(() => toast('Đã sao chép'), () => toast('Không sao chép được'));
      else if (a === 'tomorrow') moveTasks([id], addDays(S.today, 1));
      else if (a === 'move') pickDate([id]);
      else if (a === 'reopen') setStatus(id, 'open', false);
      else if (a === 'del') removeTask(id);
    });
  }
  function editTask(id) {
    const t = S.tasks.get(id);
    if (!t) return;
    openSheet('<div class="sheet-title">Sửa task</div>' +
      '<textarea class="sheet-input" id="editInput" rows="4" maxlength="2000">' + esc(t.content) + '</textarea>' +
      '<div class="sheet-row"><button class="btn" data-a="close">Huỷ</button><button class="btn primary" data-a="save">Lưu</button></div>', null, a => {
      if (a !== 'save') return;
      const v = $('#editInput').value.trim();
      const cur = S.tasks.get(id);
      if (v && cur && v !== cur.content) {
        cur.content = v;
        enqueue([id], 'updateTask', [id, { content: v }]);
      }
      closeSheet();
    });
    const ta = $('#editInput');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function pickDate(ids) {
    const t0 = S.today, first = S.tasks.get(ids[0]);
    const nextMon = addDays(t0, ((1 - dow(t0) + 7) % 7) || 7);
    const opts = [['Hôm nay', t0], ['Ngày mai', addDays(t0, 1)], ['Ngày mốt', addDays(t0, 2)], ['Thứ 2 tới', nextMon]];
    openSheet('<div class="sheet-title">Dời sang ngày</div><div class="chips">' +
      opts.map(o => '<button class="chip" data-a="d:' + o[1] + '">' + o[0] + '<small>' + DOW[dow(o[1])] + ', ' + short(o[1]) + '</small></button>').join('') +
      '</div><div class="sheet-row"><input class="sheet-input" type="date" id="dateInput" value="' + (first ? first.date : t0) + '">' +
      '<button class="btn primary" data-a="pick">Dời</button></div>' +
      '<div class="sheet-row"><button class="btn" data-a="close">Huỷ</button></div>', null, a => {
      const d = a === 'pick' ? $('#dateInput').value : a.indexOf('d:') === 0 ? a.slice(2) : '';
      if (validDate(d)) { closeSheet(); moveTasks(ids, d); }
    });
  }

  /* ================= Sự kiện ================= */
  let pressAt = 0;
  function onTaskAreaClick(e) {
    if (Date.now() - pressAt < 700) { e.preventDefault(); return; } // vừa nhấn giữ
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, row = b.closest('[data-id]'), id = row && row.dataset.id;
    if (act === 'toggle') toggle(id);
    else if (act === 'menu') { const r = b.getBoundingClientRect(); openMenu(id, finePointer.matches ? { x: r.left, y: r.bottom } : null); }
    else if (act === 'retry') retryAll();
    else if (act === 'showdone') { S.showDone = !S.showDone; S.toBottom = false; render(); }
    else if (act === 'reload') boot();
    else if (act === 'addhere') { S.tab = 'chat'; S.toBottom = true; render(); input.focus(); }
  }
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  function bindPress(el) {
    let timer = null, sx = 0, sy = 0;
    el.addEventListener('touchstart', e => {
      const b = e.target.closest('.bubble[data-id]');
      if (!b || e.touches.length > 1 || e.target.closest('.check')) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      timer = setTimeout(() => {
        timer = null;
        pressAt = Date.now();
        if (navigator.vibrate) navigator.vibrate(10);
        openMenu(b.dataset.id);
      }, 500);
    }, { passive: true });
    el.addEventListener('touchmove', e => {
      if (timer && (Math.abs(e.touches[0].clientX - sx) > 10 || Math.abs(e.touches[0].clientY - sy) > 10)) { clearTimeout(timer); timer = null; }
    }, { passive: true });
    el.addEventListener('touchend', () => { clearTimeout(timer); timer = null; });
    el.addEventListener('touchcancel', () => { clearTimeout(timer); timer = null; });
    el.addEventListener('contextmenu', e => {
      const b = e.target.closest('.bubble[data-id]');
      if (!b) return;
      e.preventDefault();
      if (Date.now() - pressAt < 1000) return; // Android bắn contextmenu sau khi đã nhấn giữ
      openMenu(b.dataset.id, finePointer.matches ? { x: e.clientX, y: e.clientY } : null);
    });
    el.addEventListener('click', onTaskAreaClick);
  }
  bindPress(list);
  bindPress($('#calDay'));
  bindPress($('#pinned'));
  $('#syncBar').addEventListener('click', e => { if (e.target.closest('[data-act="retry"]')) retryAll(); });

  // Vuốt trái/phải trên danh sách để đổi ngày
  let sw = null;
  list.addEventListener('touchstart', e => { sw = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { passive: true });
  list.addEventListener('touchend', e => {
    if (!sw) return;
    const p = e.changedTouches[0], dx = p.clientX - sw.x, dy = p.clientY - sw.y;
    if (Date.now() - sw.t < 600 && Math.abs(dx) > 70 && Math.abs(dy) < 50 && Date.now() - pressAt > 700) go(addDays(S.cur, dx < 0 ? 1 : -1));
    sw = null;
  });

  $('#prevDay').addEventListener('click', () => go(addDays(S.cur, -1)));
  $('#nextDay').addEventListener('click', () => go(addDays(S.cur, 1)));
  $('#dayTitle').addEventListener('click', () => go(S.today));
  $('#calPrev').addEventListener('click', () => setCalMonth(-1));
  $('#calNext').addEventListener('click', () => setCalMonth(1));
  $('#calGrid').addEventListener('click', e => { const b = e.target.closest('[data-date]'); if (b) go(b.dataset.date); });
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
    S.tab = b.dataset.go;
    if (S.tab === 'chat') S.toBottom = true;
    render();
  }));

  // Ô nhập: Enter gửi, Shift+Enter xuống dòng, không gửi khi bộ gõ tiếng Việt đang ghép chữ
  function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 160) + 'px'; }
  function submit() {
    const v = input.value;
    if (!v.trim()) return;
    input.value = '';
    autoGrow();
    send(v);
  }
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submit(); }
  });
  input.addEventListener('focus', () => {
    app.classList.add('typing');
    setTimeout(() => { list.scrollTop = list.scrollHeight; }, 300);
  });
  input.addEventListener('blur', () => app.classList.remove('typing'));
  $('#sendBtn').addEventListener('pointerdown', e => e.preventDefault()); // giữ bàn phím khi bấm gửi
  $('#composer').addEventListener('submit', e => { e.preventDefault(); submit(); input.focus(); });

  // Phím tắt PC
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !sheetWrap.hidden) { if (!S.locked) closeSheet(); return; }
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable || e.metaKey || e.ctrlKey || e.altKey || !sheetWrap.hidden) return;
    if (e.key === '/') { e.preventDefault(); if (S.tab !== 'chat') { S.tab = 'chat'; render(); } input.focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(addDays(S.cur, -1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(addDays(S.cur, 1)); }
    else if (e.key === 't' || e.key === 'T') go(S.today);
  });

  // Quay lại app (mở từ nền / qua nửa đêm) → cập nhật ngày và dữ liệu
  let resumedAt = Date.now();
  function resume() {
    resumedAt = Date.now();
    if (!CFG) return;
    const old = S.today, t = S.today = todayStr();
    retryAll();
    Q.chain.then(carryOver).then(() => { if (old !== t && S.cur === old) go(t); refresh(); });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  // App mở suốt trên PC không có visibilitychange: cập nhật khi bấm lại vào cửa sổ và khi qua nửa đêm
  window.addEventListener('focus', () => { if (Date.now() - resumedAt > 60000) resume(); });
  setInterval(() => { if (!document.hidden && todayStr() !== S.today) resume(); }, 60000);
  window.addEventListener('online', retryAll);
  window.addEventListener('resize', () => { if (document.activeElement === input) list.scrollTop = list.scrollHeight; });

  /* ================= Khởi động ================= */
  function boot() {
    S.today = todayStr();
    if (!S.cur) { S.cur = S.today; S.calMonth = monthOf(S.cur); }
    S.loadError = false;
    if (!CFG) { render(); openSetup(); return; }
    readCache();
    S.syncing = true;
    if (!S.restored) { // gửi nốt các thao tác chưa lưu của lần mở trước
      S.restored = true;
      readOps().forEach(op => { op.saved = true; queueOp(op); });
    }
    render();
    Q.chain.then(carryOver).then(() => Promise.all([loadDay(S.cur, true), loadMonth(S.calMonth, true)])).then(() => {
      S.syncing = false;
      S.toBottom = true;
      render();
    }, e => { S.syncing = false; onLoadError(e); });
  }
  boot();
})();
