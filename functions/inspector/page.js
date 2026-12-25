'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildCurl } = require('./curl');

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--panel:#f5f6f8;--text:#1c1f23;--soft:#59606a;--line:#d9dde3;--accent:#1f5fbf;--on-accent:#fff;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#15181c;--panel:#1e2227;--text:#eceff2;--soft:#a7afb8;--line:#363d45;--accent:#8ab4f8;--on-accent:#10151c;--bad:#ffa59e}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{max-width:70rem;margin:0 auto;padding:1.5rem 1rem 3rem}
h1{font-size:1.375rem;margin:0}
h2{font-size:1.25rem;margin:1rem 0 .5rem;overflow-wrap:anywhere}
h3{font-size:1.0625rem;margin:0}
h4{font-size:1rem;margin:1.25rem 0 .25rem}
h3:focus{outline:none}
p{margin:.25rem 0}
code,pre,.pairs,.path{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.875rem;overflow-wrap:anywhere}
pre{margin:.5rem 0;padding:.75rem;background:var(--panel);border:1px solid var(--line);border-radius:6px;max-height:24rem;overflow:auto;white-space:pre-wrap}
button,input,select,textarea{font:inherit;color:inherit}
button{min-height:2.75rem;padding:.25rem .875rem;border:1px solid var(--line);border-radius:6px;background:var(--panel);cursor:pointer}
button:disabled{opacity:.55;cursor:default}
form button{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
button.danger{color:var(--bad)}
button.link{border:0;background:none;padding:0;color:var(--accent);text-decoration:underline}
button.row{display:flex;flex-direction:column;width:100%;padding:.5rem .75rem;border:0;border-radius:0;background:none;text-align:left}
button.row:hover,button.row[aria-current=true]{background:var(--panel)}
button.row[aria-current=true]{box-shadow:inset 3px 0 var(--accent)}
input,select,textarea{width:100%;min-height:2.75rem;padding:.375rem .625rem;border:1px solid var(--soft);border-radius:6px;background:var(--bg)}
textarea{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.875rem}
input[type=checkbox]{width:1.25rem;min-height:1.25rem;margin:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
label{display:block;margin:.5rem 0}
label>span{display:block;font-weight:600}
label.check{display:flex;align-items:center;gap:.5rem;margin:0 0 0 auto;min-height:2.75rem}
label.check>span{font-weight:400}
small,.soft{color:var(--soft);font-size:.875rem}
.error{color:var(--bad)}
#message{min-height:1.5rem}
#message:not(:empty){position:sticky;top:0;z-index:1;padding:.5rem 0;background:var(--bg)}
.narrow{max-width:26rem}
.inline{display:flex;gap:.75rem;align-items:flex-end;max-width:32rem;margin-top:1.5rem}
.inline label{flex:1;margin:0}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0 1rem}
.address{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;padding:.75rem;background:var(--panel);border:1px solid var(--line);border-radius:6px}
.address code{flex:1 1 16rem}
.bar{display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:center;margin-top:1.5rem}
.bar h4{margin:0}
.end{padding-top:1.5rem}
details{margin:1rem 0}
summary{cursor:pointer;min-height:2.75rem;padding:.5rem 0;color:var(--accent)}
.rows{list-style:none;margin:.5rem 0 0;padding:0;border-top:1px solid var(--line)}
.rows li{border-bottom:1px solid var(--line)}
.columns{display:grid;gap:1.5rem;margin-top:.5rem}
.columns>*{min-width:0}
dl{display:grid;grid-template-columns:minmax(5rem,auto) minmax(0,1fr);gap:.25rem 1rem;margin:.5rem 0}
dt{color:var(--soft)}
dd{margin:0;overflow-wrap:anywhere}
.pairs dt{overflow-wrap:anywhere;max-width:16rem}
@media(max-width:40rem){.pairs{display:block}.pairs dt{max-width:none;margin-top:.5rem}.end button{flex:1}}
@media(min-width:56rem){.columns{grid-template-columns:20rem minmax(0,1fr);align-items:start}}
`;

const SCRIPT = `${buildCurl}\n${fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8')}`;
const hash = (text) => `'sha256-${crypto.createHash('sha256').update(text).digest('base64')}'`;

// Only this script and this style run, and the page can only talk to its own address. The last
// rule makes the browser refuse innerHTML and similar calls, so a mistake cannot turn text into HTML.
const CSP = `default-src 'none'; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; connect-src 'self'; ` +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Webhook inspector</title>
<style>${STYLE}</style>
</head>
<body><main>
<h1>Webhook inspector</h1>
<p id="message" role="status"></p>
<div id="app"></div>
<noscript>This page needs JavaScript.</noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

module.exports = { CSP, PAGE, SCRIPT };
