// Giả lập tối thiểu SpreadsheetApp/LockService/Utilities để chạy Code.gs bằng Node (chỉ dùng khi dev, KHÔNG dán lên Apps Script).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function formatDate(d, tz, pat) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return pat.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss/g, (m, lit) =>
    lit !== undefined ? lit : { yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second }[m]);
}

function makeSheet(name) {
  const sh = { name, data: [], maxRows: 1000 };
  const noop = () => {
    const p = new Proxy({}, { get: () => () => p });
    return p;
  };
  const range = (r, c, nr, nc) => {
    const p = new Proxy({}, {
      get(_, k) {
        if (k === 'getValues') return () => Array.from({ length: nr }, (_, i) =>
          Array.from({ length: nc }, (_, j) => { const v = (sh.data[r - 1 + i] || [])[c - 1 + j]; return v == null ? '' : v; }));
        if (k === 'setValues') return v => {
          if (v.length !== nr || v.some(row => row.length !== nc)) throw new Error('Kích thước dữ liệu không khớp range');
          if (r - 1 + nr > sh.maxRows) throw new Error('Range vượt quá kích thước sheet');
          // Sheets "ăn" dấu ' ở đầu chuỗi (quote prefix)
          v.forEach((row, i) => { const R = sh.data[r - 1 + i] || (sh.data[r - 1 + i] = []); row.forEach((x, j) => { R[c - 1 + j] = typeof x === 'string' && x[0] === "'" ? x.slice(1) : x; }); });
          return p;
        };
        return () => p; // định dạng... = no-op
      }
    });
    return p;
  };
  Object.assign(sh, {
    getName: () => name,
    getMaxRows: () => sh.maxRows,
    getLastRow: () => { for (let i = sh.data.length - 1; i >= 0; i--) if ((sh.data[i] || []).some(v => v !== '' && v != null)) return i + 1; return 0; },
    insertRowsAfter: (after, n) => { sh.maxRows += n; },
    deleteRow: r => { sh.data.splice(r - 1, 1); },
    getRange: (a, b, c, d) => typeof a === 'string' ? noop() : range(a, b, c || 1, d || 1),
    setFrozenRows: () => {}
  });
  return sh;
}

function makeContext() {
  const sheets = {};
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n)),
    setSpreadsheetTimeZone: () => {}
  };
  const props = {};
  const triggers = [];
  // Telegram giả: ghi lại request, trả lời theo __tg.reply(method, payload)
  const tg = { calls: [], reply: () => ({ ok: true, result: {} }) };
  const chain = spec => new Proxy({}, { get: (_, k) => k === 'create' ? () => { triggers.push(spec); return spec; } : (...a) => { spec[k] = a; return chain(spec); } });
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    Utilities: { formatDate, getUuid: () => crypto.randomUUID() },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => { const o = { getContent: () => s, setMimeType: () => o }; return o; }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    UrlFetchApp: {
      fetch: (url, opt) => {
        const method = url.split('/').pop(), payload = JSON.parse(opt.payload);
        tg.calls.push({ url, method, payload });
        const body = tg.reply(method, payload);
        return { getContentText: () => JSON.stringify(body), getResponseCode: () => (body.ok ? 200 : 400) };
      }
    },
    ScriptApp: {
      newTrigger: fn => chain({ handler: fn }),
      getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.handler, _t: t })),
      deleteTrigger: x => { triggers.splice(triggers.indexOf(x._t), 1); }
    },
    __sheets: sheets,
    __props: props,
    __triggers: triggers,
    __tg: tg
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  return ctx;
}

module.exports = { makeContext, formatDate };
