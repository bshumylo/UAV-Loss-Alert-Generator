#!/usr/bin/env node
/*
 * Basic structural and security checks for Подання.html.
 * No dependencies. Node.js >= 18.
 *
 * Checks:
 *   1. The file starts with <!DOCTYPE html> and declares UTF-8 in the first
 *      1024 bytes (browsers look for the charset only there).
 *   2. There is exactly one Content-Security-Policy <meta>, and it is exactly
 *      the expected policy (EXPECTED_CSP below). If you change the policy on
 *      purpose, change EXPECTED_CSP in the same commit.
 *   3. The page loads nothing from the network: no <script src>, no <link href>,
 *      no CSS @import, no url(http...). Plain links (<a href>) are allowed.
 *   4. Every inline <script> block is valid JavaScript (it compiles).
 *   5. The version in the header («Версія X.Y») equals the version in the
 *      footer («Версія X.Y · ©»). The release workflow needs both.
 *
 * Usage:
 *   node scripts/check-html.js              # checks ./Подання.html
 *   node scripts/check-html.js path/to.html
 * Exit code 0 = all checks pass, 1 = at least one check failed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const EXPECTED_CSP = {
  'default-src': ["'none'"],
  'script-src': ["'unsafe-inline'"],
  'style-src': ["'unsafe-inline'"],
  'img-src': ['data:'],
  'font-src': ['data:'],
  'connect-src': ['https://nominatim.openstreetmap.org'],
  'form-action': ["'none'"],
  'base-uri': ["'none'"],
};

const file = process.argv[2] || path.join(__dirname, '..', 'Подання.html');
const buf = fs.readFileSync(file);
const html = buf.toString('utf8');

let ok = true;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
  if (!cond) ok = false;
}

// 1. Doctype and charset.
const text = html.replace(/^﻿/, '');
check(/^<!DOCTYPE html>/i.test(text), 'file starts with <!DOCTYPE html>');
const head1024 = buf.subarray(0, 1024).toString('utf8');
check(/<meta\s+charset=["']?utf-8["']?\s*\/?>/i.test(head1024), '<meta charset="UTF-8"> is in the first 1024 bytes');

// The SheetJS block is large and contains HTML-like text inside strings,
// so scan markup only outside <script> bodies.
const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const scripts = [];
let markup = '';
let last = 0;
for (let m; (m = scriptRe.exec(html)); ) {
  markup += html.slice(last, m.index) + '<script' + m[1] + '></script>';
  scripts.push({ attrs: m[1], body: m[2], offset: m.index });
  last = scriptRe.lastIndex;
}
markup += html.slice(last);

// 2. Content-Security-Policy.
const cspMetas = markup.match(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/gi) || [];
check(cspMetas.length === 1, `exactly one CSP <meta> (found ${cspMetas.length})`);
if (cspMetas.length === 1) {
  const content = (/content="([^"]*)"/i.exec(cspMetas[0]) || [])[1] || '';
  const actual = {};
  for (const part of content.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/).filter(Boolean);
    if (name) actual[name.toLowerCase()] = values;
  }
  const norm = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k].slice().sort()]));
  check(norm(actual) === norm(EXPECTED_CSP), `CSP equals the expected policy (found: ${content})`);
}

// 3. No network resources.
const external = [];
for (const s of scripts) if (/\bsrc\s*=/i.test(s.attrs)) external.push('<script src>');
if (/<link\b[^>]*\bhref\s*=/i.test(markup)) external.push('<link href>');
if (/@import\b/i.test(markup)) external.push('@import');
if (/url\(\s*["']?(https?:)?\/\//i.test(markup)) external.push('url(http...)');
if (/<(img|iframe|embed|object|audio|video|source)\b[^>]*\b(src|data)\s*=\s*["']?(https?:)?\/\//i.test(markup)) {
  external.push('remote media');
}
check(external.length === 0, 'no resources loaded from the network' + (external.length ? ` (found: ${external.join(', ')})` : ''));

// 4. Inline scripts compile.
check(scripts.length > 0, `inline <script> blocks found: ${scripts.length}`);
scripts.forEach((s, i) => {
  const line = html.slice(0, s.offset).split('\n').length;
  try {
    new vm.Script(s.body, { filename: `script #${i + 1} (line ${line})` });
    check(true, `script #${i + 1} (line ${line}) compiles`);
  } catch (e) {
    check(false, `script #${i + 1} (line ${line}) compiles: ${e.message}`);
  }
});

// 5. Header and footer versions (same patterns as .github/workflows/release.yml).
const header = (/class="ver">Версія (\d+\.\d+)/.exec(html) || [])[1];
const footer = (/Версія (\d+\.\d+)(?= · ©)/.exec(html) || [])[1];
check(Boolean(header), `header version found (${header || 'none'})`);
check(header === footer, `header version ${header} == footer version ${footer}`);

process.exit(ok ? 0 : 1);
