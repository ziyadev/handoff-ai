const path=require('path');const http=require('http');const fs=require('fs');let pw;try{pw=require('playwright')}catch{pw=require('/opt/node-tools/node_modules/playwright')}
const ROOT=path.resolve(__dirname,'..');const MIME={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.woff2':'font/woff2'};
(async()=>{const s=http.createServer((q,r)=>{const p=path.join(ROOT,decodeURIComponent(q.url.split('?')[0]));if(!fs.existsSync(p)){r.writeHead(404);r.end();return;}r.writeHead(200,{'content-type':MIME[path.extname(p)]||'application/octet-stream'});fs.createReadStream(p).pipe(r)}).listen(0);const port=s.address().port;
const b=await pw.chromium.launch();const pg=await b.newPage();await pg.goto(`http://127.0.0.1:${port}/studio/film.html?film=/film4/film.js`);await pg.waitForFunction('window.__ready||window.__error');
console.log(await pg.evaluate(process.argv[2]));await b.close();s.close();})();
