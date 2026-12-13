'use strict';

/**
 * MAX toolbox — pure, deterministic utilities for the AI.
 * Input text in, text out. No shell, no network, no file access, no code evaluation.
 * Every tool is allowlisted by name in this registry; unknown names are refused.
 */

const crypto = require('node:crypto');

const MAX_INPUT = 2000;
const MAX_OUTPUT = 1800;
const registry = new Map();
const categoryOrder = [];

class UsageError extends Error {}
const bad = (message) => { throw new UsageError(message); };

function define(category, name, usage, description, fn) {
  if (!categoryOrder.includes(category)) categoryOrder.push(category);
  registry.set(name, { category, name, usage, description, fn });
}

// ---------- helpers ----------
const tokens = (text) => String(text).trim().split(/\s+/).filter(Boolean);
const clip = (text, max = MAX_OUTPUT) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function num(value, label = 'value') {
  const parsed = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(parsed)) bad(`${label} ek number hona chahiye, mila: "${value}"`);
  return parsed;
}

function int(value, label = 'value') {
  const parsed = num(value, label);
  if (!Number.isInteger(parsed)) bad(`${label} poora number hona chahiye, mila: "${value}"`);
  return parsed;
}

function bigInt(value, label = 'value') {
  const text = String(value).replace(/,/g, '');
  if (!/^-?\d+$/.test(text)) bad(`${label} poora number hona chahiye, mila: "${value}"`);
  return BigInt(text);
}

function fmt(value, digits = 6) {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(digits)));
}

const money = (value) => Number.isFinite(value) ? (Math.round(value * 100) / 100).toFixed(2) : 'out of range';
const pad = (value, size = 2) => String(value).padStart(size, '0');
const need = (text, usage) => { if (!String(text).trim()) bad(`Input chahiye. Use: ${usage}`); return String(text); };

function pick(list) {
  return list[crypto.randomInt(list.length)];
}

function splitWords(text) {
  return String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

// ---------- TEXT ----------
define('text', 'upper', 'upper <text>', 'UPPERCASE', (t) => need(t, 'upper hello').toUpperCase());
define('text', 'lower', 'lower <text>', 'lowercase', (t) => need(t, 'lower HELLO').toLowerCase());
define('text', 'title_case', 'title_case <text>', 'Title Case Every Word', (t) => need(t, 'title_case hello world')
  .toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, lead, letter) => lead + letter.toUpperCase()));
define('text', 'reverse_text', 'reverse_text <text>', 'Reverse the characters', (t) => [...need(t, 'reverse_text abc')].reverse().join(''));
define('text', 'word_count', 'word_count <text>', 'Words, characters, lines, sentences, reading time', (t) => {
  const text = need(t, 'word_count some text');
  const words = tokens(text).length;
  const sentences = (text.match(/[^.!?]+[.!?]*/g) || []).filter((s) => s.trim()).length;
  return [
    `Words: ${words}`,
    `Characters: ${text.length} (without spaces: ${text.replace(/\s/g, '').length})`,
    `Lines: ${text.split('\n').length}`,
    `Sentences: ${sentences}`,
    `Reading time: ~${Math.max(1, Math.round(words / 200))} min`,
  ].join('\n');
});
define('text', 'slugify', 'slugify <text>', 'URL/channel-safe slug', (t) => need(t, 'slugify Hello World')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
define('text', 'camel_case', 'camel_case <text>', 'camelCase', (t) => {
  const parts = splitWords(need(t, 'camel_case hello world'));
  return parts.map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word)).join('');
});
define('text', 'snake_case', 'snake_case <text>', 'snake_case', (t) => splitWords(need(t, 'snake_case HelloWorld')).join('_'));
define('text', 'kebab_case', 'kebab_case <text>', 'kebab-case', (t) => splitWords(need(t, 'kebab_case HelloWorld')).join('-'));
define('text', 'sort_lines', 'sort_lines [--desc] <lines>', 'Sort lines A-Z (or Z-A with --desc)', (t) => {
  const desc = /^--desc\s+/i.test(t);
  const lines = String(t).replace(/^--desc\s+/i, '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) bad('Lines chahiye (har line alag).');
  lines.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return (desc ? lines.reverse() : lines).join('\n');
});
define('text', 'unique_lines', 'unique_lines <lines>', 'Remove duplicate lines, keep order', (t) => {
  const seen = new Set();
  const out = [];
  for (const line of need(t, 'unique_lines a\\nb\\na').split('\n')) {
    const key = line.trim();
    if (key && !seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out.join('\n');
});
define('text', 'remove_extra_spaces', 'remove_extra_spaces <text>', 'Collapse repeated spaces/tabs', (t) => need(t, 'remove_extra_spaces a   b')
  .split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n'));
define('text', 'rot13', 'rot13 <text>', 'ROT13 (apply again to undo)', (t) => need(t, 'rot13 Hello')
  .replace(/[a-z]/gi, (c) => String.fromCharCode((c <= 'Z' ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26)));
define('text', 'caesar', 'caesar <shift -25..25> <text>', 'Caesar cipher', (t) => {
  const match = /^(-?\d+)\s+([\s\S]+)$/.exec(String(t).trim());
  if (!match) bad('Use: caesar 3 hello');
  const shift = ((Number(match[1]) % 26) + 26) % 26;
  return match[2].replace(/[a-z]/gi, (ch) => {
    const base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + shift) % 26) + base);
  });
});
define('text', 'palindrome_check', 'palindrome_check <text>', 'Is it a palindrome?', (t) => {
  const clean = need(t, 'palindrome_check level').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return clean && clean === [...clean].reverse().join('') ? 'Yes — it is a palindrome.' : 'No — it is not a palindrome.';
});
define('text', 'anagram_check', 'anagram_check <a> | <b>', 'Are two words/phrases anagrams?', (t) => {
  const parts = /[|,]/.test(t) ? String(t).split(/[|,]/) : tokens(t);
  if (parts.length !== 2) bad('Use: anagram_check listen | silent');
  const norm = (value) => [...value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')].sort().join('');
  return norm(parts[0]) && norm(parts[0]) === norm(parts[1]) ? 'Yes — they are anagrams.' : 'No — not anagrams.';
});
define('text', 'word_frequency', 'word_frequency <text>', 'Top 10 most used words', (t) => {
  const counts = new Map();
  for (const word of need(t, 'word_frequency a b a').toLowerCase().match(/[\p{L}\p{N}']+/gu) || []) counts.set(word, (counts.get(word) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([word, n]) => `${word}: ${n}`).join('\n');
});

// ---------- ENCODE ----------
const MORSE = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--',
  N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', _: '..--.-', '@': '.--.-.',
};
const MORSE_REVERSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

define('encode', 'url_encode', 'url_encode <text>', 'Percent-encode for URLs', (t) => encodeURIComponent(need(t, 'url_encode a b')));
define('encode', 'url_decode', 'url_decode <text>', 'Decode percent-encoding', (t) => {
  try { return decodeURIComponent(need(t, 'url_decode a%20b')); } catch { return bad('Ye valid percent-encoding nahi hai.'); }
});
define('encode', 'hex_encode', 'hex_encode <text>', 'Text to hex', (t) => Buffer.from(need(t, 'hex_encode Hi'), 'utf8').toString('hex'));
define('encode', 'hex_decode', 'hex_decode <hex>', 'Hex to text', (t) => {
  const clean = need(t, 'hex_decode 4869').replace(/0x|\s/gi, '');
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2) bad('Valid even-length hex chahiye.');
  return Buffer.from(clean, 'hex').toString('utf8');
});
define('encode', 'binary_encode', 'binary_encode <text>', 'Text to 8-bit binary', (t) => [...Buffer.from(need(t, 'binary_encode A'), 'utf8')].map((b) => b.toString(2).padStart(8, '0')).join(' '));
define('encode', 'binary_decode', 'binary_decode <bits>', 'Binary to text', (t) => {
  const groups = tokens(need(t, 'binary_decode 01000001'));
  if (!groups.every((g) => /^[01]{8}$/.test(g))) bad('Har group 8 bits (0/1) ka hona chahiye.');
  return Buffer.from(groups.map((g) => parseInt(g, 2))).toString('utf8');
});
define('encode', 'morse_encode', 'morse_encode <text>', 'Text to Morse code', (t) => need(t, 'morse_encode SOS').toUpperCase().split(/\s+/)
  .map((word) => [...word].map((ch) => MORSE[ch] || '?').join(' ')).join(' / '));
define('encode', 'morse_decode', 'morse_decode <morse>', 'Morse code to text', (t) => need(t, 'morse_decode ... --- ...').trim().split(/\s*\/\s*|\s{3,}/)
  .map((word) => word.trim().split(/\s+/).map((code) => MORSE_REVERSE[code] || '?').join('')).join(' '));
define('encode', 'html_escape', 'html_escape <text>', 'Escape & < > " \'', (t) => need(t, 'html_escape <b>').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
define('encode', 'html_unescape', 'html_unescape <text>', 'Undo HTML escaping', (t) => need(t, 'html_unescape &lt;b&gt;')
  .replace(/&#(\d{1,6});/g, (_m, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&'));
define('encode', 'crc32', 'crc32 <text>', 'CRC32 checksum (hex)', (t) => {
  let crc = 0xffffffff;
  for (const byte of Buffer.from(need(t, 'crc32 hello'), 'utf8')) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
});
define('encode', 'hash_all', 'hash_all <text>', 'MD5, SHA-1, SHA-256, SHA-512 of the text', (t) => {
  const text = need(t, 'hash_all hello');
  return ['md5', 'sha1', 'sha256', 'sha512'].map((algo) => `${algo}: ${crypto.createHash(algo).update(text).digest('hex')}`).join('\n');
});
define('encode', 'jwt_decode', 'jwt_decode <token>', 'Decode a JWT header+payload (signature is NOT verified)', (t) => {
  const parts = need(t, 'jwt_decode aaa.bbb.ccc').trim().split('.');
  if (parts.length < 2) bad('JWT me 2-3 parts (dots se alag) hone chahiye.');
  try {
    const read = (part) => JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return `Header: ${JSON.stringify(read(parts[0]), null, 1)}\nPayload: ${JSON.stringify(read(parts[1]), null, 1)}\n(signature verify nahi hota — trust mat karo)`;
  } catch { return bad('Ye valid JWT nahi lag raha.'); }
});

// ---------- MATH ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function below1000(n) {
  const out = [];
  if (n >= 100) { out.push(`${ONES[Math.floor(n / 100)]} hundred`); n %= 100; }
  if (n >= 20) { out.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '')); } else if (n > 0 || !out.length) { out.push(ONES[n]); }
  return out.join(' ');
}

function numberToWords(value) {
  if (value === 0) return 'zero';
  const parts = [];
  let rest = Math.abs(value);
  for (let scale = 0; rest > 0; scale += 1) {
    const chunk = rest % 1000;
    if (chunk) parts.unshift(`${below1000(chunk)}${SCALES[scale] ? ` ${SCALES[scale]}` : ''}`);
    rest = Math.floor(rest / 1000);
  }
  return (value < 0 ? 'minus ' : '') + parts.join(' ');
}

const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const toRoman = (n) => ROMAN.reduce((acc, [value, symbol]) => { while (n >= value) { acc += symbol; n -= value; } return acc; }, '');

function stats(list) {
  const sorted = [...list].sort((a, b) => a - b);
  const sum = list.reduce((a, b) => a + b, 0);
  const mean = sum / list.length;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const counts = new Map();
  for (const n of list) counts.set(n, (counts.get(n) || 0) + 1);
  const top = Math.max(...counts.values());
  const modes = top > 1 ? [...counts].filter(([, c]) => c === top).map(([n]) => n) : [];
  const variance = list.reduce((acc, n) => acc + (n - mean) ** 2, 0);
  return { count: list.length, sum, mean, median, modes, min: sorted[0], max: sorted[sorted.length - 1], popStd: Math.sqrt(variance / list.length), sampleStd: list.length > 1 ? Math.sqrt(variance / (list.length - 1)) : NaN };
}

define('math', 'base_convert', 'base_convert <number> <from_base> <to_base>', 'Convert between bases 2-36', (t) => {
  const [value, from, to] = tokens(need(t, 'base_convert 255 10 16'));
  const fromBase = int(from, 'from_base');
  const toBase = int(to, 'to_base');
  if (!value || fromBase < 2 || fromBase > 36 || toBase < 2 || toBase > 36) bad('Use: base_convert 255 10 16 (bases 2-36)');
  let total = 0n;
  for (const ch of value.toLowerCase()) {
    const digit = parseInt(ch, 36);
    if (Number.isNaN(digit) || digit >= fromBase) bad(`"${value}" base ${fromBase} me valid nahi hai.`);
    total = total * BigInt(fromBase) + BigInt(digit);
  }
  return `${value} (base ${fromBase}) = ${total.toString(toBase)} (base ${toBase})`;
});
define('math', 'roman_numeral', 'roman_numeral <1-3999 | roman>', 'Number <-> Roman numerals', (t) => {
  const text = need(t, 'roman_numeral 1994').trim();
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (n < 1 || n > 3999) bad('1 se 3999 ke beech number do.');
    return toRoman(n);
  }
  const upper = text.toUpperCase();
  if (!/^[MDCLXVI]+$/.test(upper)) bad('Valid number ya roman numeral do.');
  let total = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const value = Object.fromEntries(ROMAN.filter(([, s]) => s.length === 1).map(([v, s]) => [s, v]));
    total += value[upper[i]] < (value[upper[i + 1]] || 0) ? -value[upper[i]] : value[upper[i]];
  }
  if (toRoman(total) !== upper) bad('Ye valid roman numeral nahi hai.');
  return String(total);
});
define('math', 'number_to_words', 'number_to_words <integer>', 'English words for a number (up to trillions)', (t) => {
  const n = int(need(t, 'number_to_words 1234'), 'number');
  if (Math.abs(n) >= 1e15) bad('Number 1e15 se chhota hona chahiye.');
  return numberToWords(n);
});
define('math', 'is_prime', 'is_prime <n>', 'Prime check (n up to 1e14)', (t) => {
  const n = int(need(t, 'is_prime 97'), 'n');
  if (n < 0 || n > 1e14) bad('n 0 se 1e14 ke beech hona chahiye.');
  if (n < 2) return `${n} is not prime.`;
  for (let d = 2; d * d <= n; d += d === 2 ? 1 : 2) if (n % d === 0) return `${n} is NOT prime (divisible by ${d}).`;
  return `${n} is prime.`;
});
define('math', 'prime_factors', 'prime_factors <n>', 'Prime factorisation (n up to 1e13)', (t) => {
  let n = int(need(t, 'prime_factors 360'), 'n');
  if (n < 2 || n > 1e13) bad('n 2 se 1e13 ke beech hona chahiye.');
  const original = n;
  const found = new Map();
  for (let d = 2; d * d <= n; d += d === 2 ? 1 : 2) while (n % d === 0) { found.set(d, (found.get(d) || 0) + 1); n /= d; }
  if (n > 1) found.set(n, (found.get(n) || 0) + 1);
  return `${original} = ${[...found].map(([p, e]) => (e > 1 ? `${p}^${e}` : String(p))).join(' × ')}`;
});
define('math', 'gcd_lcm', 'gcd_lcm <a> <b> [c ...]', 'GCD and LCM of integers', (t) => {
  const list = tokens(need(t, 'gcd_lcm 12 18')).map((v) => bigInt(v, 'number'));
  if (list.length < 2 || list.length > 10 || list.some((v) => v <= 0n)) bad('2-10 positive integers do.');
  const gcd = (a, b) => (b === 0n ? a : gcd(b, a % b));
  const g = list.reduce(gcd);
  const l = list.reduce((a, b) => (a / gcd(a, b)) * b);
  return `GCD: ${g}\nLCM: ${l}`;
});
define('math', 'factorial', 'factorial <0-170>', 'n! (exact)', (t) => {
  const n = int(need(t, 'factorial 10'), 'n');
  if (n < 0 || n > 170) bad('n 0 se 170 ke beech hona chahiye.');
  let result = 1n;
  for (let i = 2n; i <= BigInt(n); i += 1n) result *= i;
  const text = result.toString();
  return text.length <= 300 ? `${n}! = ${text}` : `${n}! = ${text.slice(0, 40)}…${text.slice(-10)} (${text.length} digits)`;
});
define('math', 'fibonacci', 'fibonacci <0-300>', 'n-th Fibonacci number (exact)', (t) => {
  const n = int(need(t, 'fibonacci 10'), 'n');
  if (n < 0 || n > 300) bad('n 0 se 300 ke beech hona chahiye.');
  let a = 0n;
  let b = 1n;
  const seq = [];
  for (let i = 0; i < n; i += 1) { if (i < 15) seq.push(a); [a, b] = [b, a + b]; }
  return `F(${n}) = ${a}${n <= 15 && n > 0 ? `\nSequence: ${seq.join(', ')}, ${a}` : ''}`;
});
define('math', 'percentage', 'percentage "20% of 500" | "50 of 200" | "100 to 150"', 'Percent of, percent share, percent change', (t) => {
  const text = need(t, 'percentage 20% of 500').trim().toLowerCase();
  let match = /^([\d.,]+)\s*%\s*of\s*([\d.,]+)$/.exec(text);
  if (match) return `${match[1]}% of ${match[2]} = ${fmt(num(match[1]) / 100 * num(match[2]))}`;
  match = /^([\d.,]+)\s+of\s+([\d.,]+)$/.exec(text);
  if (match) { const b = num(match[2]); if (!b) bad('Dusra number 0 nahi ho sakta.'); return `${match[1]} is ${fmt(num(match[1]) / b * 100, 4)}% of ${match[2]}`; }
  match = /^(-?[\d.,]+)\s+to\s+(-?[\d.,]+)$/.exec(text);
  if (match) { const a = num(match[1]); if (!a) bad('Starting number 0 nahi ho sakta.'); const change = (num(match[2]) - a) / Math.abs(a) * 100; return `${match[1]} → ${match[2]} = ${change >= 0 ? '+' : ''}${fmt(change, 4)}%`; }
  return bad('Use: percentage 20% of 500 | 50 of 200 | 100 to 150');
});
define('math', 'number_stats', 'number_stats <n1> <n2> ...', 'Mean, median, mode, min, max, std-dev', (t) => {
  const list = String(need(t, 'number_stats 1 2 3')).split(/[\s,;]+/).filter(Boolean).map((v) => num(v, 'number'));
  if (list.length < 1 || list.length > 500) bad('1 se 500 numbers do.');
  const s = stats(list);
  return [`Count: ${s.count}`, `Sum: ${fmt(s.sum)}`, `Mean: ${fmt(s.mean)}`, `Median: ${fmt(s.median)}`, `Mode: ${s.modes.length ? s.modes.join(', ') : 'none'}`,
    `Min: ${fmt(s.min)}  Max: ${fmt(s.max)}  Range: ${fmt(s.max - s.min)}`, `Std dev: ${fmt(s.popStd)} (population), ${fmt(s.sampleStd)} (sample)`].join('\n');
});
define('math', 'emi_calculator', 'emi_calculator <principal> <annual_rate_%> <months>', 'Loan EMI, total payment, total interest', (t) => {
  const [principal, rate, months] = tokens(need(t, 'emi_calculator 500000 9 60')).map((v) => num(v));
  if (!(principal > 0) || !(rate >= 0) || !Number.isInteger(months) || months < 1 || months > 1200) bad('Use: emi_calculator 500000 9 60 (principal, rate%, months)');
  const r = rate / 12 / 100;
  const emi = r === 0 ? principal / months : (principal * r * (1 + r) ** months) / ((1 + r) ** months - 1);
  return `EMI: ${money(emi)} / month\nTotal payment: ${money(emi * months)}\nTotal interest: ${money(emi * months - principal)}`;
});
define('math', 'compound_interest', 'compound_interest <principal> <rate_%> <years> [times_per_year]', 'Future value with compound interest', (t) => {
  const [principal, rate, years, times = 1] = tokens(need(t, 'compound_interest 1000 10 2')).map((v) => num(v));
  if (!(principal > 0) || !(rate >= 0) || !(years > 0) || !(times >= 1)) bad('Use: compound_interest 1000 10 2 [12]');
  const total = principal * (1 + rate / 100 / times) ** (times * years);
  return `Final amount: ${money(total)}\nInterest earned: ${money(total - principal)}`;
});
define('math', 'bmi', 'bmi <kg> <cm>', 'Body-mass index', (t) => {
  const [kg, cm] = tokens(need(t, 'bmi 70 175')).map((v) => num(v));
  if (!(kg > 0) || !(cm > 50 && cm < 300)) bad('Use: bmi 70 175 (kg, cm)');
  const value = kg / (cm / 100) ** 2;
  const label = value < 18.5 ? 'underweight' : value < 25 ? 'normal' : value < 30 ? 'overweight' : 'obese';
  return `BMI: ${value.toFixed(2)} (${label}) — sirf general guide, medical advice nahi.`;
});
define('math', 'tip_split', 'tip_split <bill> <tip_%> <people>', 'Tip and per-person split', (t) => {
  const [bill, tip, people] = tokens(need(t, 'tip_split 100 10 4')).map((v) => num(v));
  if (!(bill >= 0) || !(tip >= 0) || !Number.isInteger(people) || people < 1) bad('Use: tip_split 100 10 4');
  const total = bill * (1 + tip / 100);
  return `Tip: ${money(total - bill)}\nTotal: ${money(total)}\nPer person: ${money(total / people)}`;
});

// ---------- CONVERT ----------
const UNITS = {
  length: { base: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344, nmi: 1852 },
    alias: { meter: 'm', metre: 'm', kilometer: 'km', kilometre: 'km', centimeter: 'cm', millimeter: 'mm', inch: 'in', inches: 'in', foot: 'ft', feet: 'ft', yard: 'yd', mile: 'mi' } },
  weight: { base: { mg: 0.000001, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237, st: 6.35029318 },
    alias: { gram: 'g', kilogram: 'kg', pound: 'lb', ounce: 'oz', tonne: 't', stone: 'st', lbs: 'lb' } },
  volume: { base: { ml: 0.001, l: 1, tsp: 0.00492892159375, tbsp: 0.01478676478125, floz: 0.0295735295625, cup: 0.2365882365, pt: 0.473176473, qt: 0.946352946, gal: 3.785411784 },
    alias: { liter: 'l', litre: 'l', milliliter: 'ml', gallon: 'gal', teaspoon: 'tsp', tablespoon: 'tbsp', pint: 'pt', quart: 'qt' } },
  speed: { base: { ms: 1, kmh: 1 / 3.6, mph: 0.44704, knot: 1852 / 3600, fps: 0.3048 }, alias: { 'm/s': 'ms', 'km/h': 'kmh', kph: 'kmh', kn: 'knot', kt: 'knot' } },
  area: { base: { sqm: 1, sqkm: 1e6, sqft: 0.09290304, sqyd: 0.83612736, acre: 4046.8564224, ha: 10000, sqmi: 2589988.110336 }, alias: { hectare: 'ha', acres: 'acre', 'm2': 'sqm', 'km2': 'sqkm', 'ft2': 'sqft' } },
  data: { base: { bit: 0.125, byte: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 }, alias: { b: 'byte', bytes: 'byte', bits: 'bit' } },
};

function makeConverter(kind) {
  const { base, alias } = UNITS[kind];
  const resolve = (raw) => {
    const key = String(raw).toLowerCase().replace(/\.$/, '');
    if (base[key]) return key;
    if (alias[key]) return alias[key];
    if (key.endsWith('s') && (base[key.slice(0, -1)] || alias[key.slice(0, -1)])) return resolve(key.slice(0, -1));
    return bad(`Unit "${raw}" nahi mila. Units: ${Object.keys(base).join(', ')}`);
  };
  return (t) => {
    const parts = tokens(need(t, `${kind}_convert 10 ${Object.keys(base)[0]} ${Object.keys(base)[1]}`)).filter((p) => !/^(to|in|into)$/i.test(p));
    if (parts.length !== 3) bad(`Use: ${kind}_convert <value> <from> <to>`);
    const value = num(parts[0], 'value');
    const from = resolve(parts[1]);
    const to = resolve(parts[2]);
    return `${fmt(value)} ${from} = ${fmt((value * base[from]) / base[to])} ${to}`;
  };
}

define('convert', 'length_convert', 'length_convert <value> <from> <to>', 'mm cm m km in ft yd mi nmi', makeConverter('length'));
define('convert', 'weight_convert', 'weight_convert <value> <from> <to>', 'mg g kg t oz lb st', makeConverter('weight'));
define('convert', 'volume_convert', 'volume_convert <value> <from> <to>', 'ml l tsp tbsp floz cup pt qt gal', makeConverter('volume'));
define('convert', 'speed_convert', 'speed_convert <value> <from> <to>', 'ms kmh mph knot fps', makeConverter('speed'));
define('convert', 'area_convert', 'area_convert <value> <from> <to>', 'sqm sqkm sqft sqyd acre ha sqmi', makeConverter('area'));
define('convert', 'data_size_convert', 'data_size_convert <value> <from> <to>', 'bit byte kb mb gb tb kib mib gib tib', makeConverter('data'));
define('convert', 'temperature_convert', 'temperature_convert <value> <c|f|k> <c|f|k>', 'Celsius / Fahrenheit / Kelvin', (t) => {
  const parts = tokens(need(t, 'temperature_convert 100 c f')).filter((p) => !/^(to|in|into)$/i.test(p));
  if (parts.length !== 3) bad('Use: temperature_convert 100 c f');
  const value = num(parts[0], 'value');
  const unit = (u) => { const k = u.toLowerCase().replace(/[°]/g, '')[0]; return ['c', 'f', 'k'].includes(k) ? k : bad('Unit c, f ya k hona chahiye.'); };
  const from = unit(parts[1]);
  const to = unit(parts[2]);
  const celsius = from === 'c' ? value : from === 'f' ? (value - 32) * 5 / 9 : value - 273.15;
  if (celsius < -273.15) bad('Absolute zero se kam temperature possible nahi.');
  const out = to === 'c' ? celsius : to === 'f' ? celsius * 9 / 5 + 32 : celsius + 273.15;
  return `${fmt(value)}°${from.toUpperCase()} = ${fmt(out, 4)}°${to.toUpperCase()}`;
});

// ---------- DATE ----------
const TZ_ALIAS = { IST: 'Asia/Kolkata', UTC: 'UTC', GMT: 'UTC', EST: 'America/New_York', EDT: 'America/New_York', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles', CST: 'America/Chicago', CET: 'Europe/Paris', JST: 'Asia/Tokyo', BST: 'Europe/London', AEST: 'Australia/Sydney', SGT: 'Asia/Singapore', PKT: 'Asia/Karachi' };
const DAY_MS = 86400000;

function zone(raw) {
  const name = TZ_ALIAS[String(raw).toUpperCase()] || String(raw);
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); } catch { return bad(`Timezone "${raw}" nahi mila. Example: Asia/Kolkata, UTC, America/New_York`); }
  return name;
}

function wallClock(ts, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o = {};
  for (const p of f.formatToParts(new Date(ts))) o[p.type] = p.value;
  return Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second);
}
const offsetMs = (ts, tz) => wallClock(ts, tz) - Math.floor(ts / 1000) * 1000;

function parseDate(raw) {
  const text = String(raw).trim().toLowerCase();
  if (text === 'now' || text === 'today') return new Date();
  if (text === 'tomorrow') return new Date(Date.now() + DAY_MS);
  if (text === 'yesterday') return new Date(Date.now() - DAY_MS);
  if (/^\d{9,10}$/.test(text)) return new Date(Number(text) * 1000);
  if (/^\d{12,13}$/.test(text)) return new Date(Number(text));
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](\d{2}):(\d{2})(?::(\d{2}))?)?z?$/.exec(text);
  if (!m) bad(`Date samajh nahi aayi: "${raw}". Format: YYYY-MM-DD ya YYYY-MM-DD HH:MM (UTC)`);
  const [y, mo, d, h = 0, mi = 0, s = 0] = m.slice(1).map((v) => (v === undefined ? 0 : Number(v)));
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) bad(`"${raw}" valid date nahi hai.`);
  return date;
}

const iso = (date) => date.toISOString().replace('.000Z', 'Z');
const dateOnly = (date) => date.toISOString().slice(0, 10);

function calendarDiff(from, to) {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  let months = to.getUTCMonth() - from.getUTCMonth();
  let days = to.getUTCDate() - from.getUTCDate();
  if (days < 0) { months -= 1; days += new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 0)).getUTCDate(); }
  if (months < 0) { years -= 1; months += 12; }
  return { years, months, days };
}

define('date', 'current_time', 'current_time [timezone]', 'Current date/time in any timezone (default UTC)', (t) => {
  const tz = zone(String(t).trim() || 'UTC');
  const now = new Date();
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'full', timeStyle: 'long' }).format(now)}\nUTC: ${iso(now)}\nUnix: ${Math.floor(now.getTime() / 1000)}`;
});
define('date', 'unix_to_date', 'unix_to_date <seconds|milliseconds>', 'Unix timestamp to readable date', (t) => {
  const n = int(need(t, 'unix_to_date 1700000000'), 'timestamp');
  const date = new Date(Math.abs(n) > 1e11 ? n : n * 1000);
  if (Number.isNaN(date.getTime())) bad('Timestamp range se bahar hai.');
  return `${iso(date)}\n${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'full', timeStyle: 'medium' }).format(date)} UTC`;
});
define('date', 'date_to_unix', 'date_to_unix <YYYY-MM-DD [HH:MM]>', 'Date (UTC) to Unix timestamp', (t) => `${Math.floor(parseDate(need(t, 'date_to_unix 2026-01-01')).getTime() / 1000)}`);
define('date', 'date_diff', 'date_diff <date1> <date2>', 'Days/weeks/hours between two dates', (t) => {
  const match = /^(\S+(?:\s\d{2}:\d{2}(?::\d{2})?)?)\s+(\S+(?:\s\d{2}:\d{2}(?::\d{2})?)?)$/.exec(need(t, 'date_diff 2026-01-01 2026-03-01').trim());
  if (!match) bad('Use: date_diff 2026-01-01 2026-03-01');
  const a = parseDate(match[1]);
  const b = parseDate(match[2]);
  const [from, to] = a <= b ? [a, b] : [b, a];
  const ms = to - from;
  const cal = calendarDiff(from, to);
  return `${dateOnly(from)} → ${dateOnly(to)}\nDays: ${Math.floor(ms / DAY_MS)}  (weeks: ${fmt(ms / DAY_MS / 7, 2)}, hours: ${Math.floor(ms / 3600000)})\nCalendar: ${cal.years}y ${cal.months}m ${cal.days}d`;
});
define('date', 'add_days', 'add_days <date> <days (+/-)>', 'Date plus/minus N days', (t) => {
  const parts = tokens(need(t, 'add_days 2026-12-13 20'));
  if (parts.length < 2) bad('Use: add_days 2026-12-13 20');
  const days = int(parts[parts.length - 1], 'days');
  if (Math.abs(days) > 100000) bad('Days 100000 se kam rakho.');
  const date = parseDate(parts.slice(0, -1).join(' '));
  const result = new Date(date.getTime() + days * DAY_MS);
  return `${dateOnly(date)} ${days >= 0 ? '+' : '-'} ${Math.abs(days)} days = ${dateOnly(result)} (${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' }).format(result)})`;
});
define('date', 'weekday_of', 'weekday_of <date>', 'Which weekday is a date?', (t) => {
  const date = parseDate(need(t, 'weekday_of 2026-12-13'));
  return `${dateOnly(date)} is a ${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' }).format(date)}`;
});
define('date', 'countdown_to', 'countdown_to <date>', 'Time left until (or since) a date', (t) => {
  const target = parseDate(need(t, 'countdown_to 2027-01-01'));
  const diff = target - Date.now();
  const abs = Math.abs(diff);
  const text = `${Math.floor(abs / DAY_MS)}d ${Math.floor((abs % DAY_MS) / 3600000)}h ${Math.floor((abs % 3600000) / 60000)}m`;
  return diff >= 0 ? `${text} left until ${iso(target)}` : `${text} ago (${iso(target)})`;
});
define('date', 'age_from_birthdate', 'age_from_birthdate <YYYY-MM-DD>', 'Exact age from a birth date', (t) => {
  const birth = parseDate(need(t, 'age_from_birthdate 2000-01-01'));
  const now = new Date();
  if (birth > now) bad('Birth date future me nahi ho sakti.');
  const cal = calendarDiff(birth, now);
  return `${cal.years} years, ${cal.months} months, ${cal.days} days (${Math.floor((now - birth) / DAY_MS)} days total)`;
});
define('date', 'timezone_convert', 'timezone_convert <YYYY-MM-DD HH:MM> <from_tz> <to_tz>', 'Convert a clock time between timezones', (t) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})\s+(\S+)\s+(?:to\s+)?(\S+)$/i.exec(need(t, 'timezone_convert 2026-12-13 18:00 Asia/Kolkata UTC').trim());
  if (!match) bad('Use: timezone_convert 2026-12-13 18:00 Asia/Kolkata UTC');
  const [y, mo, d, h, mi] = match.slice(1, 6).map(Number);
  const checkDate = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== mo - 1 || checkDate.getUTCDate() !== d || checkDate.getUTCHours() !== h || checkDate.getUTCMinutes() !== mi) bad('Valid calendar date and 24-hour time chahiye.');
  const from = zone(match[6]);
  const to = zone(match[7]);
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  let ts = guess - offsetMs(guess, from);
  ts = guess - offsetMs(ts, from);
  const show = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  return `${show(from)} (${from})\n= ${show(to)} (${to})`;
});

// ---------- DEV ----------
const HTTP = { 100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 413: 'Payload Too Large', 415: 'Unsupported Media Type', 418: "I'm a teapot", 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
const PORTS = { 20: 'FTP data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 67: 'DHCP', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 143: 'IMAP', 161: 'SNMP', 389: 'LDAP', 443: 'HTTPS', 445: 'SMB', 465: 'SMTPS', 587: 'SMTP submission', 993: 'IMAPS', 995: 'POP3S', 1433: 'MS SQL Server', 1521: 'Oracle DB', 3000: 'common dev server', 3306: 'MySQL', 3389: 'RDP', 5432: 'PostgreSQL', 5672: 'RabbitMQ', 6379: 'Redis', 8080: 'HTTP alternate', 8443: 'HTTPS alternate', 9200: 'Elasticsearch', 27017: 'MongoDB' };
const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur'.split(' ');

function parseColor(raw) {
  const text = String(raw).trim().toLowerCase();
  let m = /^#?([0-9a-f]{6})$/.exec(text);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^#?([0-9a-f]{3})$/.exec(text);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(text);
  if (m && m.slice(1).every((v) => Number(v) <= 255)) return m.slice(1).map(Number);
  m = /^hsl\(\s*(\d{1,3})\s*,\s*(\d{1,3})%?\s*,\s*(\d{1,3})%?\s*\)$/.exec(text);
  if (m) {
    const h = Number(m[1]) % 360;
    const s = Math.min(100, Number(m[2])) / 100;
    const l = Math.min(100, Number(m[3])) / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return [0, 8, 4].map((n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))));
  }
  return bad('Color do: #ff8800, rgb(255,136,0) ya hsl(32,100%,50%)');
}

function describeColor([r, g, b]) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r / 255) h = ((g - b) / 255 / d) % 6; else if (max === g / 255) h = (b - r) / 255 / d + 2; else h = (r - g) / 255 / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return `HEX: ${hex}\nRGB: rgb(${r}, ${g}, ${b})\nHSL: hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)\nInteger (Discord embed color): ${(r << 16) + (g << 8) + b}`;
}

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.length === 0) quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (quoted) bad('CSV me closing quote missing hai.');
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

define('dev', 'password_generator', 'password_generator [length 8-64] [nosymbols]', 'Cryptographically random password', (t) => {
  const parts = tokens(t);
  const length = parts.find((p) => /^\d+$/.test(p)) ? Number(parts.find((p) => /^\d+$/.test(p))) : 16;
  if (length < 8 || length > 64) bad('Length 8 se 64 ke beech rakho.');
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
  if (!parts.includes('nosymbols')) sets.push('!@#$%^&*-_+=?');
  const all = sets.join('');
  const chars = sets.map((set) => pick([...set]));
  while (chars.length < length) chars.push(pick([...all]));
  for (let i = chars.length - 1; i > 0; i -= 1) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
});
define('dev', 'color_convert', 'color_convert <#hex | rgb(r,g,b) | hsl(h,s%,l%)>', 'Convert colors between HEX/RGB/HSL', (t) => describeColor(parseColor(need(t, 'color_convert #ff8800'))));
define('dev', 'random_color', 'random_color', 'A random color in all formats', () => describeColor([crypto.randomInt(256), crypto.randomInt(256), crypto.randomInt(256)]));
define('dev', 'csv_to_json', 'csv_to_json <csv with header line>', 'CSV text to a JSON array', (t) => {
  const rows = parseCsv(need(t, 'csv_to_json name,age\\nAnn,30'));
  if (rows.length < 2) bad('Kam se kam header + 1 row chahiye.');
  const header = rows[0].map((value, i) => value.trim() || `col${i + 1}`);
  return JSON.stringify(rows.slice(1, 101).map((row) => Object.fromEntries(header.map((key, i) => [key, row[i] ?? '']))));
});
define('dev', 'lorem_ipsum', 'lorem_ipsum [sentences 1-10]', 'Placeholder text', (t) => {
  const count = String(t).trim() ? int(t, 'sentences') : 3;
  if (count < 1 || count > 10) bad('1 se 10 sentences do.');
  return Array.from({ length: count }, () => {
    const sentence = Array.from({ length: 8 + crypto.randomInt(8) }, () => pick(LOREM)).join(' ');
    return `${sentence[0].toUpperCase()}${sentence.slice(1)}.`;
  }).join(' ');
});
define('dev', 'http_status', 'http_status <code | words>', 'Meaning of an HTTP status code', (t) => {
  const text = need(t, 'http_status 404').trim().toLowerCase();
  if (/^\d{3}$/.test(text)) return HTTP[text] ? `${text} ${HTTP[text]}` : `${text}: standard list me nahi hai.`;
  const hits = Object.entries(HTTP).filter(([, name]) => name.toLowerCase().includes(text));
  return hits.length ? hits.map(([code, name]) => `${code} ${name}`).join('\n') : bad('Code ya naam nahi mila.');
});
define('dev', 'port_lookup', 'port_lookup <port | service>', 'What runs on a common port?', (t) => {
  const text = need(t, 'port_lookup 443').trim().toLowerCase();
  if (/^\d+$/.test(text)) return PORTS[text] ? `${text}: ${PORTS[text]}` : `${text}: common ports list me nahi hai.`;
  const hits = Object.entries(PORTS).filter(([, name]) => name.toLowerCase().includes(text));
  return hits.length ? hits.map(([port, name]) => `${port}: ${name}`).join('\n') : bad('Port ya service nahi mili.');
});
define('dev', 'semver_compare', 'semver_compare <v1> <v2>', 'Which version is newer?', (t) => {
  const parts = tokens(need(t, 'semver_compare 1.2.3 1.10.0'));
  if (parts.length !== 2) bad('Use: semver_compare 1.2.3 1.10.0');
  const parse = (v) => {
    const m = /^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$/.exec(v);
    if (!m) return bad('Invalid SemVer. Use x.y.z with optional prerelease/build metadata.');
    const pre = m[4] ? m[4].split('.') : [];
    if (pre.some((part) => !part || /^0\\d+$/.test(part))) return bad('Invalid SemVer prerelease identifier.');
    return { nums: m.slice(1, 4).map(BigInt), pre };
  };
  const a = parse(parts[0]);
  const b = parse(parts[1]);
  let order = 0;
  for (let i = 0; i < 3 && !order; i += 1) order = a.nums[i] < b.nums[i] ? -1 : a.nums[i] > b.nums[i] ? 1 : 0;
  if (!order && !a.pre.length && b.pre.length) order = 1;
  else if (!order && a.pre.length && !b.pre.length) order = -1;
  for (let i = 0; !order && i < Math.min(a.pre.length, b.pre.length); i += 1) {
    const left = a.pre[i], right = b.pre[i];
    const leftNumeric = /^\\d+$/.test(left), rightNumeric = /^\\d+$/.test(right);
    if (leftNumeric && rightNumeric) { const x = BigInt(left), y = BigInt(right); order = x < y ? -1 : x > y ? 1 : 0; }
    else if (leftNumeric !== rightNumeric) order = leftNumeric ? -1 : 1;
    else order = left < right ? -1 : left > right ? 1 : 0;
  }
  if (!order && a.pre.length !== b.pre.length) order = a.pre.length < b.pre.length ? -1 : 1;
  return order === 0 ? `${parts[0]} = ${parts[1]} (same)` : order > 0 ? `${parts[0]} is NEWER than ${parts[1]}` : `${parts[1]} is NEWER than ${parts[0]}`;
});
define('dev', 'char_codes', 'char_codes <text up to 30 chars>', 'Unicode code point of each character', (t) => {
  const chars = [...need(t, 'char_codes A')].slice(0, 30);
  return chars.map((ch) => `${ch} → ${ch.codePointAt(0)} (U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`).join('\n');
});

// ---------- DISCORD ----------
const DISCORD_EPOCH = 1420070400000n;
const PERMISSIONS = ['CreateInstantInvite', 'KickMembers', 'BanMembers', 'Administrator', 'ManageChannels', 'ManageGuild', 'AddReactions', 'ViewAuditLog', 'PrioritySpeaker', 'Stream', 'ViewChannel', 'SendMessages', 'SendTTSMessages', 'ManageMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory', 'MentionEveryone', 'UseExternalEmojis', 'ViewGuildInsights', 'Connect', 'Speak', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'UseVAD', 'ChangeNickname', 'ManageNicknames', 'ManageRoles', 'ManageWebhooks', 'ManageGuildExpressions', 'UseApplicationCommands', 'RequestToSpeak', 'ManageEvents', 'ManageThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'UseExternalStickers', 'SendMessagesInThreads', 'UseEmbeddedActivities', 'ModerateMembers'];

define('discord', 'snowflake_decode', 'snowflake_decode <discord id>', 'Creation date of any Discord ID (user/channel/message/role)', (t) => {
  const id = bigInt(need(t, 'snowflake_decode 175928847299117063'), 'id');
  if (id < 4194304n) bad('Ye valid Discord snowflake nahi lag raha.');
  const ms = Number((id >> 22n) + DISCORD_EPOCH);
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) bad('Snowflake range se bahar hai.');
  return `Created: ${date.toISOString().replace('T', ' ').replace('Z', ' UTC')}\nUnix: ${Math.floor(ms / 1000)}\nWorker: ${(id & 0x3e0000n) >> 17n}  Process: ${(id & 0x1f000n) >> 12n}  Increment: ${id & 0xfffn}`;
});
define('discord', 'permission_decode', 'permission_decode <integer | PermissionName ...>', 'Permission integer <-> permission names', (t) => {
  const text = need(t, 'permission_decode 8').trim();
  if (/^\d+$/.test(text)) {
    const value = BigInt(text);
    const names = PERMISSIONS.filter((_name, bit) => (value >> BigInt(bit)) & 1n);
    return names.length ? `${names.length} permission(s):\n${names.join(', ')}` : 'Koi permission set nahi.';
  }
  let total = 0n;
  for (const name of text.split(/[\s,+|]+/).filter(Boolean)) {
    const bit = PERMISSIONS.findIndex((p) => p.toLowerCase() === name.toLowerCase());
    if (bit < 0) bad(`"${name}" permission nahi mili. Example: ManageRoles BanMembers`);
    total |= 1n << BigInt(bit);
  }
  return `Permission integer: ${total}`;
});
define('discord', 'discord_timestamp', 'discord_timestamp <YYYY-MM-DD [HH:MM] | unix>', 'All Discord <t:...> timestamp formats', (t) => {
  const seconds = Math.floor(parseDate(need(t, 'discord_timestamp 2026-12-13 12:00')).getTime() / 1000);
  return [['t', 'short time'], ['T', 'long time'], ['d', 'short date'], ['D', 'long date'], ['f', 'short date+time'], ['F', 'full'], ['R', 'relative']].map(([style, label]) => `<t:${seconds}:${style}>  (${label})`).join('\n');
});
define('discord', 'mention_format', 'mention_format <user|role|channel> <id>', 'Build a mention string from an ID', (t) => {
  const [kind, id] = tokens(need(t, 'mention_format user 123456789012345678'));
  if (!/^\d{17,20}$/.test(id || '')) bad('Valid 17-20 digit Discord ID chahiye.');
  const forms = { user: `<@${id}>`, role: `<@&${id}>`, channel: `<#${id}>` };
  return forms[String(kind).toLowerCase()] || bad('Pehla word user, role ya channel hona chahiye.');
});
define('discord', 'discord_markdown', 'discord_markdown <bold|italic|underline|strike|spoiler|code|codeblock|quote|h1|h2|h3> <text>', 'Wrap text in Discord markdown', (t) => {
  const match = /^(\w+)\s+([\s\S]+)$/.exec(need(t, 'discord_markdown bold hello').trim());
  if (!match) bad('Use: discord_markdown spoiler secret text');
  const styles = { bold: (x) => `**${x}**`, italic: (x) => `*${x}*`, underline: (x) => `__${x}__`, strike: (x) => `~~${x}~~`, spoiler: (x) => `||${x}||`, code: (x) => `\`${x}\``, codeblock: (x) => `\`\`\`\n${x}\n\`\`\``, quote: (x) => `> ${x}`, h1: (x) => `# ${x}`, h2: (x) => `## ${x}`, h3: (x) => `### ${x}` };
  const style = styles[match[1].toLowerCase()];
  return style ? style(match[2]) : bad(`Style nahi mila. Options: ${Object.keys(styles).join(', ')}`);
});
define('discord', 'channel_name_format', 'channel_name_format <text>', 'Make a valid Discord text-channel name', (t) => {
  const name = need(t, 'channel_name_format My Cool Channel').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  return name || bad('Is text se koi valid naam nahi bana.');
});

// ---------- FUN ----------
const EIGHT_BALL = ['It is certain.', 'Without a doubt.', 'Yes — definitely.', 'You may rely on it.', 'Most likely.', 'Outlook good.', 'Signs point to yes.', 'Reply hazy, try again.', 'Ask again later.', 'Better not tell you now.', 'Cannot predict now.', 'Concentrate and ask again.', "Don't count on it.", 'My reply is no.', 'My sources say no.', 'Outlook not so good.', 'Very doubtful.'];

define('fun', 'coin_flip', 'coin_flip', 'Heads or tails', () => (crypto.randomInt(2) ? 'Heads' : 'Tails'));
define('fun', 'dice_roll', 'dice_roll [NdM+K]', 'Roll dice, e.g. 2d6+3 (default 1d6)', (t) => {
  const match = /^(\d{1,3})?d(\d{1,4})([+-]\d{1,6})?$/i.exec(String(t).trim() || '1d6');
  if (!match) bad('Use: dice_roll 2d6+3');
  const count = Number(match[1] || 1);
  const sides = Number(match[2]);
  const bonus = Number(match[3] || 0);
  if (count < 1 || count > 100 || sides < 2) bad('1-100 dice, har dice me kam se kam 2 sides.');
  const rolls = Array.from({ length: count }, () => crypto.randomInt(sides) + 1);
  return `Rolls: ${rolls.join(', ')}${bonus ? ` (${bonus > 0 ? '+' : ''}${bonus})` : ''}\nTotal: ${rolls.reduce((a, b) => a + b, 0) + bonus}`;
});
define('fun', 'pick_random', 'pick_random <a, b, c>', 'Pick one option at random', (t) => {
  const options = String(need(t, 'pick_random pizza, burger')).split(/[,|\n]/).map((o) => o.trim()).filter(Boolean);
  if (options.length < 2) bad('Kam se kam 2 options do (comma se alag).');
  return pick(options);
});
define('fun', 'shuffle_list', 'shuffle_list <a, b, c>', 'Shuffle a list', (t) => {
  const options = String(need(t, 'shuffle_list a, b, c')).split(/[,|\n]/).map((o) => o.trim()).filter(Boolean);
  if (options.length < 2 || options.length > 100) bad('2 se 100 items do (comma se alag).');
  for (let i = options.length - 1; i > 0; i -= 1) { const j = crypto.randomInt(i + 1); [options[i], options[j]] = [options[j], options[i]]; }
  return options.join(', ');
});
define('fun', 'magic_8ball', 'magic_8ball <question>', 'Ask the magic 8-ball', (t) => { need(t, 'magic_8ball will it work'); return pick(EIGHT_BALL); });

// ---------- public API ----------
const normalizeName = (name) => String(name || '').trim().toLowerCase().replace(/-/g, '_');
const names = () => [...registry.keys()];
const get = (name) => registry.get(normalizeName(name)) || null;
const count = registry.size;
const CATEGORIES = categoryOrder.map((name) => ({ name, count: [...registry.values()].filter((tool) => tool.category === name).length }));
const isCategory = (name) => CATEGORIES.some((category) => category.name === String(name).toLowerCase()) || String(name).toLowerCase() === 'toolbox';

function run(name, input = '') {
  const tool = get(name);
  if (!tool) return { ok: false, error: `Unknown tool "${String(name).slice(0, 40)}". Use toolbox_list to see valid names.`, unknown: true };
  const text = String(input ?? '');
  if (text.length > MAX_INPUT) return { ok: false, error: `Input ${MAX_INPUT} characters se chhota rakho.`, usage: tool.usage };
  try {
    return { ok: true, tool: tool.name, category: tool.category, output: clip(String(tool.fn(text.trim()))) };
  } catch (error) {
    if (error instanceof UsageError) return { ok: false, error: error.message, usage: tool.usage };
    return { ok: false, error: 'Tool safely fail ho gaya — input check karo.', usage: tool.usage };
  }
}

/** Compact listing for the model (`toolbox_list`) and for `!ai tools <category>`. */
function list(category = '') {
  const wanted = String(category).toLowerCase();
  const tools = [...registry.values()].filter((tool) => !wanted || wanted === 'toolbox' || tool.category === wanted);
  return tools.map((tool) => ({ name: tool.name, category: tool.category, usage: tool.usage, description: tool.description }));
}

function describe(category) {
  const wanted = String(category).toLowerCase();
  if (wanted === 'toolbox') return CATEGORIES.map((c) => `${c.name} (${c.count}): ${list(c.name).map((tool) => tool.name).join(', ')}`).join('\n');
  return list(wanted).map((tool) => `${tool.usage} — ${tool.description}`).join('\n');
}

/** `!ai slugify Hello World` -> { name: 'slugify', input: 'Hello World' } when the first word is a tool. */
function parseDirect(text) {
  const match = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(String(text || ''));
  if (!match) return null;
  const tool = get(match[1]);
  return tool ? { name: tool.name, input: (match[2] || '').trim() } : null;
}

module.exports = { run, list, describe, parseDirect, get, names, isCategory, CATEGORIES, count, MAX_INPUT, MAX_OUTPUT };
