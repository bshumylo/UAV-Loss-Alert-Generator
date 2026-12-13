#!/usr/bin/env node
/*
 * Basic structural and security checks for Подання.html.
 * No dependencies. Node.js >= 18.
 *
 * Checks:
 *   1. The file starts with <!DOCTYPE html>, <html>, <head>, then
 *      <meta charset="UTF-8"> and the CSP <meta>, all in the first 1024 bytes
 *      (browsers look for the charset only there, and a CSP <meta> protects
 *      only what comes after it).
 *   2. HTML comments are closed, and every <script> is opened and closed once.
 *      Commented-out markup does not count for any check.
 *   3. There is exactly one Content-Security-Policy <meta>, it has no
 *      duplicate directives, and it is exactly the expected policy
 *      (EXPECTED_CSP below). If you change the policy on purpose, change
 *      EXPECTED_CSP in the same commit.
 *   4. The page loads nothing from the network: no <script src>, no <link href>,
 *      no CSS @import, no url(http...), no remote media, no <meta refresh>.
 *      Plain links (<a href>) are allowed.
 *   5. Every inline <script> block has no attributes (so it runs as a classic
 *      script), compiles, and all blocks compile together (no clashing
 *      top-level let/const/class names across blocks).
 *   6. The version in the header («Версія X.Y») equals the version in the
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
check(/^<!DOCTYPE html>\s*<html[^>]*>\s*<head>\s*<meta charset="UTF-8">\s*<meta http-equiv="Content-Security-Policy"/i.test(head1024.replace(/^\uFEFF/, '')), 'file starts with doctype, <head>, <meta charset>, then the CSP <meta>');

// The SheetJS block is large and contains HTML-like text inside strings,
// so scan markup only outside <script> bodies.
const scriptRe = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const scripts = [];
const taggedComments = [];
let markup = '';
let last = 0;
for (let m; (m = scriptRe.exec(html)); ) {
  if (m[0].startsWith('<!--')) {
    // A comment that holds tags usually means a lost '-->' that hides markup.
    if (/<\/?[a-z]/i.test(m[0].slice(4, -3))) taggedComments.push(html.slice(0, m.index).split('\n').length);
    markup += html.slice(last, m.index);
    last = scriptRe.lastIndex;
    continue;
  }
  markup += html.slice(last, m.index) + '<script' + m[1] + '></script>';
  scripts.push({ attrs: m[1], body: m[2], offset: m.index });
  last = scriptRe.lastIndex;
}
markup += html.slice(last);
check(!/<!--/.test(markup), 'no unterminated <!-- comment');
check(taggedComments.length === 0, 'no HTML comment hides tags' + (taggedComments.length ? ` (comment at line ${taggedComments.join(', ')})` : ''));
check(!/<script\b(?![^>]*><\/script>)/i.test(markup) && !/<\/script/i.test(markup.replace(/<script[^>]*><\/script>/gi, '')), 'every <script> is opened and closed once');

// 2. Content-Security-Policy.
const cspMetas = markup.match(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/gi) || [];
check(cspMetas.length === 1, `exactly one CSP <meta> (found ${cspMetas.length})`);
if (cspMetas.length === 1) {
  const content = (/\scontent\s*=\s*"([^"]*)"/i.exec(cspMetas[0]) || [])[1] || '';
  const dups = [];
  const actual = {};
  for (const part of content.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/).filter(Boolean);
    if (name) { if (name.toLowerCase() in actual) dups.push(name); actual[name.toLowerCase()] = values; }
  }
  const norm = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k].slice().sort()]));
  check(dups.length === 0, `no duplicate CSP directives${dups.length ? ' (found: ' + dups + ')' : ''}`);
  check(norm(actual) === norm(EXPECTED_CSP), `CSP equals the expected policy (found: ${content})`);
}

// 3. No network resources.
const external = [];
for (const s of scripts) if (/\bsrc\s*=/i.test(s.attrs)) external.push('<script src>');
if (/<link\b[^>]*\bhref\s*=/i.test(markup)) external.push('<link href>');
if (/@import\b/i.test(markup)) external.push('@import');
if (/url\(\s*["']?(https?:)?\/\//i.test(markup)) external.push('url(http...)');
if (/<(img|iframe|embed|object|audio|video|source)\b[^>]*\b(src|srcset|data|poster)\s*=\s*["']?[^"'>]*?(https?:)?\/\//i.test(markup)) {
  external.push('remote media');
}
if (/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(markup)) external.push('meta refresh');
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

scripts.forEach((s, i) => check(!s.attrs.trim(), `script #${i + 1} has no attributes (got: ${s.attrs.trim() || 'none'})`));
try { new vm.Script('void 0;\n' + scripts.map((s) => s.body).join('\n;\n')); check(true, 'scripts share one global scope without clashes'); }
catch (e) { check(false, 'scripts share one global scope without clashes: ' + e.message); }

// 5. Header and footer versions (same patterns as .github/workflows/release.yml).
const header = (/class="ver">Версія (\d+\.\d+)/.exec(html) || [])[1];
const footer = (/Версія (\d+\.\d+)(?= · ©)/.exec(html) || [])[1];
check(Boolean(header), `header version found (${header || 'none'})`);
check(header === footer, `header version ${header} == footer version ${footer}`);

process.exit(ok ? 0 : 1);
