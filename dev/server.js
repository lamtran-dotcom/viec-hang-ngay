// Chạy thử ở máy: node dev/server.js → http://localhost:5178
// Phục vụ thư mục docs/ (giao diện) và giả lập Apps Script API ở /exec bằng cách gọi thẳng doPost() trong Code.gs.
// Dữ liệu chỉ nằm trong RAM. Khoá dev: "dev-key-0123456789" (tự điền sẵn vào app).
// Dev: /?now=2026-12-01T21:00:00%2B07:00 giả lập giờ trình duyệt; GET /fail/on | /fail/off giả lập lỗi mạng; GET /dump xem "sheet".
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeContext } = require('./gas-mock');

const ROOT = path.join(__dirname, '..', 'docs');
const PORT = Number(process.env.PORT) || 5178;
const DELAY = Number(process.env.DELAY ?? 300);
const DEV_KEY = 'dev-key-0123456789';
const g = makeContext();
g.setup();
g.__props.API_KEY = DEV_KEY;
let fail = false;

const SHIM = `<script>
(function () {
  if (!localStorage.getItem('viec-hang-ngay:config'))
    localStorage.setItem('viec-hang-ngay:config', JSON.stringify({ url: '/exec', key: '${DEV_KEY}' }));
  var now = new URLSearchParams(location.search).get('now');
  if (now) {
    var off = new Date(now) - Date.now(), D = Date;
    window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + off); } static now() { return D.now() + off; } };
  }
})();
</script>`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'POST' && url === '/exec') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => setTimeout(() => {
      if (fail) { res.writeHead(502); return res.end(); }
      const out = g.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(out.getContent());
    }, DELAY));
    return;
  }
  if (url === '/fail/on' || url === '/fail/off') { fail = url === '/fail/on'; return json(res, 200, { fail }); }
  if (url === '/dump') return json(res, 200, { Tasks: g.__sheets.Tasks.data, Notes: g.__sheets.Notes.data });
  const file = path.join(ROOT, url === '/' ? 'index.html' : path.normalize(url).replace(/^([/\\])+/, ''));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  let data = fs.readFileSync(file);
  if (file.endsWith('index.html')) data = data.toString('utf8').replace('<head>', '<head>' + SHIM);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(data);
}).listen(PORT, '127.0.0.1', () => console.log('Dev server: http://localhost:' + PORT));
