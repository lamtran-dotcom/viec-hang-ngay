const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const host = 'taskcongviec.localhost:5190';
const types = {
  'index.html':'text/html; charset=utf-8', 'app.js':'text/javascript; charset=utf-8',
  'styles.css':'text/css; charset=utf-8', 'manifest.webmanifest':'application/manifest+json',
  'icon-180.png':'image/png', 'icon-192.png':'image/png', 'icon-512.png':'image/png'
};
http.createServer((req,res)=>{
  function fail(status){res.writeHead(status); res.end();}
  if(req.headers.host !== host) return fail(403);
  if(!['GET','HEAD'].includes(req.method)) return fail(405);
  const url=req.url.split('?')[0];
  const name=url==='/'?'index.html':url.slice(1);
  if(!Object.hasOwn(types,name))return fail(404);
  fs.readFile(path.join(__dirname,'docs',name),(err,data)=>{
    if(err)return fail(500);
    if(name==='index.html')data=data.toString().replace('<title>Việc hằng ngày</title>','<title>taskcongviec · Việc hằng ngày</title>');
    if(name==='manifest.webmanifest')data=JSON.stringify({...JSON.parse(data),name:'taskcongviec',short_name:'taskcongviec'});
    res.writeHead(200,{'Content-Type':types[name],'Cache-Control':'no-cache','X-Frame-Options':'DENY',
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://script.google.com https://script.googleusercontent.com; base-uri 'none'; frame-ancestors 'none'"});
    res.end(data);
  });
}).listen(5190,'127.0.0.1');
