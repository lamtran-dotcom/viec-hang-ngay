// Kiểm tra logic Code.gs: node dev/test.js
const assert = require('assert');
const { makeContext, formatDate } = require('./gas-mock');

const g = makeContext();
const plain = x => JSON.parse(JSON.stringify(x));
const call = (fn, ...a) => plain(g[fn](...a));
const TODAY = formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const id = n => 'test-id-' + String(n).padStart(4, '0');
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('✓', name); };

t('setup idempotent', () => {
  assert.equal(g.setup(), 'OK');
  assert.equal(g.setup(), 'OK');
  assert.deepEqual(g.__sheets.Tasks.data[0], ['id', 'content', 'date', 'status', 'origin_date', 'carried_count', 'created_at', 'done_at']);
  assert.equal(g.__sheets.Tasks.getLastRow(), 1);
});

t('addTasks + getDay', () => {
  const r = call('addTasks', [{ id: id(1), content: '  Mua sữa ', date: TODAY }, { id: id(2), content: '=1+1', date: TODAY }]);
  assert.equal(r.tasks.length, 2);
  const d = call('getDay', TODAY);
  assert.equal(d.tasks.length, 2);
  assert.equal(d.tasks[0].content, 'Mua sữa');
  assert.equal(d.tasks[1].content, '=1+1');
  assert.equal(d.tasks[0].origin_date, TODAY);
  assert.equal(d.tasks[0].carried_count, 0);
  assert.equal(d.tasks[0].status, 'open');
  assert.match(d.tasks[0].created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

t('addTasks gửi lại cùng id không tạo trùng', () => {
  call('addTasks', [{ id: id(1), content: 'Mua sữa', date: TODAY }]);
  assert.equal(g.__sheets.Tasks.getLastRow(), 3);
});

t('updateTask dời ngày: carried+1, giữ origin; dời lại cùng ngày không tăng', () => {
  const mai = add(TODAY, 1);
  let r = call('updateTask', id(1), { date: mai });
  assert.equal(r.tasks[0].date, mai);
  assert.equal(r.tasks[0].carried_count, 1);
  assert.equal(r.tasks[0].origin_date, TODAY);
  r = call('updateTask', id(1), { date: mai });
  assert.equal(r.tasks[0].carried_count, 1);
  assert.equal(call('getDay', TODAY).tasks.length, 1);
  assert.equal(call('getDay', mai).tasks.length, 1);
});

t('updateTask status done/open cập nhật done_at', () => {
  let r = call('updateTask', id(2), { status: 'done' });
  assert.equal(r.tasks[0].status, 'done');
  assert.ok(r.tasks[0].done_at);
  r = call('updateTask', id(2), { status: 'open' });
  assert.equal(r.tasks[0].done_at, '');
});

t('getOverdue + updateTask nhiều id', () => {
  const y = add(TODAY, -1), y2 = add(TODAY, -3);
  call('addTasks', [{ id: id(3), content: 'Tồn 1', date: y }, { id: id(4), content: 'Tồn 2', date: y2 }, { id: id(5), content: 'Xong rồi', date: y, status: 'done' }]);
  const o = call('getOverdue');
  assert.deepEqual(o.tasks.map(x => x.id).sort(), [id(3), id(4)]);
  const r = call('updateTask', [id(3), id(4)], { date: add(TODAY, 1) });
  assert.equal(r.tasks.length, 2);
  assert.ok(r.tasks.every(x => x.carried_count === 1));
  assert.equal(call('getOverdue').tasks.length, 0);
});

t('dropped không hiện trong getDay', () => {
  call('updateTask', id(2), { status: 'dropped' });
  assert.equal(call('getDay', TODAY).tasks.length, 0);
});

t('saveNote upsert + getMonthSummary', () => {
  call('saveNote', TODAY, 'Plan: họp 9h');
  call('saveNote', TODAY, '+ ghi chú mới');
  assert.equal(g.__sheets.Notes.getLastRow(), 2);
  assert.equal(call('getDay', TODAY).note, '+ ghi chú mới');
  const m = call('getMonthSummary', TODAY.slice(0, 7));
  assert.equal(m.days[TODAY].note, true);
  const mai = add(TODAY, 1);
  if (mai.slice(0, 7) === TODAY.slice(0, 7)) assert.equal(m.days[mai].open, 3);
});

t('stats ngày & tuần', () => {
  const s = call('getDay', TODAY).stats;
  assert.equal(s.day.carried, 1); // id(1) bị dời khỏi hôm nay
  assert.ok(s.week.from <= TODAY && s.week.to >= TODAY);
});

t('deleteTask', () => {
  assert.equal(call('deleteTask', id(5)).deleted, true);
  assert.equal(call('deleteTask', id(5)).deleted, false);
});

t('validate input', () => {
  assert.throws(() => g.getDay('2026-02-30'), /không tồn tại/);
  assert.throws(() => g.getDay('01/12/2026'), /không hợp lệ/);
  assert.throws(() => g.addTasks([{ id: id(9), content: '   ', date: TODAY }]), /trống/);
  assert.throws(() => g.addTasks([{ id: 'x', content: 'a', date: TODAY }]), /id/);
  assert.throws(() => g.addTasks([]), /không hợp lệ/);
  assert.throws(() => g.updateTask(id(1), { status: 'xx' }), /Trạng thái/);
  assert.throws(() => g.updateTask(id(1), {}), /Không có gì/);
  assert.throws(() => g.updateTask('khong-co-id-nay', { status: 'done' }), /Không tìm thấy/);
  assert.throws(() => g.getMonthSummary('2026-1'), /Tháng/);
  assert.throws(() => g.saveNote(TODAY, 5), /Ghi chú/);
});

t('append vượt maxRows tự chèn thêm dòng', () => {
  g.__sheets.Tasks.maxRows = g.__sheets.Tasks.getLastRow();
  call('addTasks', [{ id: id(10), content: 'a', date: TODAY }, { id: id(11), content: 'b', date: TODAY }]);
  assert.equal(call('getDay', TODAY).tasks.length, 2);
});

t('carryOver: chỉ dời task open quá hạn sang hôm nay', () => {
  const y = add(TODAY, -2);
  call('addTasks', [{ id: id(20), content: 'Quá hạn', date: y }, { id: id(21), content: 'Xong cũ', date: y, status: 'done' }, { id: id(22), content: 'Bỏ cũ', date: y, status: 'dropped' }]);
  const r = call('carryOver');
  assert.equal(r.today, TODAY);
  assert.deepEqual(r.tasks.map(x => x.id), [id(20)]);
  assert.equal(r.tasks[0].date, TODAY);
  assert.equal(r.tasks[0].origin_date, y);
  assert.equal(r.tasks[0].carried_count, 1);
  assert.equal(call('carryOver').tasks.length, 0);
  assert.equal(call('getOverdue').tasks.length, 0);
  assert.equal(call('getDay', y).tasks.map(x => x.id).join(), id(21));
  assert.equal(call('getDay', TODAY).tasks.find(x => x.content === '=1+1'), undefined); // id(2) đã dropped
});

t('Telegram: chưa cấu hình thì báo rõ, không gửi', () => {
  assert.match(g.sendReminder(), /Chưa kết nối/);
  assert.throws(() => g.linkTelegram(), /TELEGRAM_TOKEN/);
  assert.equal(g.__tg.calls.length, 0);
});

t('Telegram: linkTelegram lưu chat id', () => {
  g.__props.TELEGRAM_TOKEN = 'SECRET-TOKEN-123';
  g.__tg.reply = m => m === 'getUpdates' ? { ok: true, result: [] } : { ok: true, result: {} };
  assert.throws(() => g.linkTelegram(), /nhắn \/start/);
  g.__tg.reply = m => m === 'getUpdates'
    ? { ok: true, result: [{ message: { chat: { id: 111, type: 'group' } } }, { message: { chat: { id: 777, type: 'private', first_name: 'Lâm' } } }] }
    : { ok: true, result: {} };
  assert.match(g.linkTelegram(), /777/);
  assert.equal(g.__props.TELEGRAM_CHAT_ID, '777');
  const last = g.__tg.calls.pop();
  assert.equal(last.method, 'sendMessage');
  assert.equal(last.payload.chat_id, '777');
});

t('Telegram: sendReminder tự dời tồn, mục "Phải làm trước" lên đầu, escape HTML', () => {
  call('addTasks', [{ id: id(30), content: 'Tồn lâu <b>&</b>', date: add(TODAY, -4) }]);
  g.__tg.calls.length = 0;
  assert.match(g.sendReminder(), /Đã gửi/);
  const msg = g.__tg.calls[0].payload;
  assert.equal(msg.parse_mode, 'HTML');
  const text = msg.text;
  assert.ok(text.includes('<b>📌 PHẢI LÀM TRƯỚC</b>\n\n<b>1.</b> Tồn lâu &lt;b&gt;&amp;&lt;/b&gt;\n      🟥 <i>tồn 4 ngày</i>'), text);
  assert.ok(text.indexOf('Tồn lâu') < text.indexOf('📝 VIỆC HÔM NAY'), text);
  assert.ok(text.includes('<b>2.</b> Quá hạn\n      🟥 <i>tồn 2 ngày</i>'), text);
  assert.ok(/\n\n<b>3\.<\/b> a\n\n<b>4\.<\/b> b/.test(text), text); // đánh số liên tục, cách 1 dòng trống
  assert.ok(text.includes('<a href="https://lamtran-dotcom.github.io/viec-hang-ngay/">👉 Mở app</a>'), text);
  assert.equal(call('getDay', TODAY).tasks.find(x => x.id === id(30)).date, TODAY); // đã tự dời
});

t('Telegram: hết task thì không gửi', () => {
  const ids = call('getDay', TODAY).tasks.filter(x => x.status === 'open').map(x => x.id);
  call('updateTask', ids, { status: 'done' });
  g.__tg.calls.length = 0;
  assert.match(g.sendReminder(), /không gửi/);
  assert.equal(g.__tg.calls.length, 0);
});

t('Telegram: lỗi API không lộ token', () => {
  g.__tg.reply = () => ({ ok: false, description: 'Unauthorized' });
  assert.throws(() => g.linkTelegram(), e => /Unauthorized/.test(e.message) && !e.message.includes('SECRET-TOKEN-123'));
});

t('setupReminders: tạo 3 trigger, chạy lại không trùng; stopReminders xoá hết', () => {
  g.setupReminders();
  g.setupReminders();
  assert.equal(g.__triggers.length, 3);
  assert.deepEqual(g.__triggers.map(x => [x.atHour[0], x.nearMinute[0]]), [[9, 0], [14, 0], [17, 30]]);
  assert.deepEqual(g.__triggers[0].inTimezone, ['Asia/Ho_Chi_Minh']);
  g.stopReminders();
  assert.equal(g.__triggers.length, 0);
});

t('doPost: bắt buộc đúng khoá, chỉ gọi được hàm trong danh sách', () => {
  const post = body => JSON.parse(g.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  delete g.__props.API_KEY;
  let r = post({ key: 'x', fn: 'ping' });
  assert.equal(r.ok, false); assert.equal(r.auth, true); assert.match(r.error, /createApiKey/);
  const key = g.createApiKey();
  assert.equal(key.length, 64);
  assert.equal(post({ key: key.slice(0, -1) + 'z', fn: 'ping' }).auth, true);
  assert.equal(post({ fn: 'ping' }).auth, true);
  r = post({ key, fn: 'ping' });
  assert.deepEqual(r, { ok: true, result: 'pong' });
  r = post({ key, fn: 'createApiKey' });
  assert.equal(r.ok, false); assert.match(r.error, /Hàm không hợp lệ/);
  assert.equal(post({ key, fn: 'constructor' }).ok, false);
  assert.equal(post({ key, fn: 'setupReminders' }).ok, false);
  r = post({ key, fn: 'getDay', args: [TODAY] });
  assert.equal(r.ok, true); assert.equal(r.result.date, TODAY);
  r = post({ key, fn: 'getDay', args: ['bad'] });
  assert.equal(r.ok, false); assert.equal(r.auth, false); assert.match(r.error, /Ngày/);
  assert.equal(JSON.parse(g.doPost({ postData: { contents: 'không phải json' } }).getContent()).ok, false);
  assert.equal(JSON.parse(g.doGet().getContent()).ok, true);
  assert.ok(!g.doGet().getContent().includes('Tasks'));
});

console.log(`\n${pass} test OK`);
