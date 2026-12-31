// Finds strings that look like secrets, for project cards and the brain index.
// It can miss some, so it's a safety net and not a guarantee.
// Every pattern stays close to linear: repeats are bounded or can't restart inside their own match.
export const REDACTED = "[redacted]";

const KEY_START = /-----BEGIN[A-Z0-9 ]*PRIVATE[ ]KEY/gi;
const KEY_END = /-----END[A-Z0-9 ]*PRIVATE[ ]KEY[A-Z ]*-*/i;
const KEY_BODY = /^(?:[a-z0-9+/=]*|(?:Proc-Type|DEK-Info):.*)$/i;

const TOKENS = [
  /(?<![a-z0-9])sk-(?:ant-)?[a-z0-9_-]{12,}/gi,
  /(?<![a-z0-9])[rs]k_(?:live|test)_[a-z0-9]{12,}/gi,
  /(?:gh[pousr]_|github_pat_)[a-z0-9_]{12,}/gi,
  /AKIA[A-Z0-9]{16}|AIza[\w-]{20,}|xox[a-z]-[\w-]{10,}/gi,
  /(?<![A-Za-z0-9])ASIA[A-Z0-9]{16}/g,
  /(?<![a-z0-9])(?:glpat-[\w-]{16,}|npm_[a-z0-9]{30,}|hf_[a-z0-9]{24,})/gi,
  /(?<![A-Za-z0-9])(?:SG\.[\w-]{16,}\.[\w-]{16,}|GOCSPX-[\w-]{20,})/g,
  // Package names start with pypi- too, but they are shorter and rarely hold a digit.
  /(?<![a-z0-9])pypi-(?=[\w-]{0,200}\d)[\w-]{30,}/gi,
  /hooks\.slack\.com\/(?:services|workflows|triggers)\/[\w/-]{16,}/gi,
];
const DOTTED = /[\w-]+(?:\.[\w-]+)*/g;

// The i flag pairs i with I only, so the Turkish letters are listed, composed and decomposed.
const I = String.raw`(?:[i\u0131\u0130]\u0307?)`;
// Endings such as those in şifresi, parolam, parolanız and şifreleri.
const ENDING = `(?:l[ae]r)?(?:s?${I}|${I}?[mn](?:${I}z)?)?`;
// As part of a longer word, as in compass, pass means something else.
const PASSWORD = String.raw`(?:password|passwd|passphrase|(?<![a-z0-9\u00c0-\u024f])pass|pwd(?![=:][\\/~])|` +
  String.raw`(?:parola|(?:s\u0327?|\u015f)${I}fre)${ENDING})`;
const NAME = String.raw`(?:${PASSWORD}|token|secret|` +
  String.raw`(?:api|access|account|private|secret|signing|encryption)[_-]?key(?:[_-]?base)?)`;
const GAP = String.raw`[^\S\r\n]*`;
// Allows a quoted name, as in JSON, and bold Markdown.
const assign = name => String.raw`(${name}\\?["'\x60*_]{0,3}${GAP}(?::=|=>|[:=])\*{0,2}${GAP})\\?`;
const ASSIGN = assign(NAME);
// The last form covers quotes that are escaped themselves, as in JSON inside a string.
const QUOTED = new RegExp(ASSIGN +
  String.raw`(?:(?<!\\)"(?:\\.|[^"\\\r\n]){8,500}"|(?<!\\)'(?:\\.|[^'\\\r\n]){8,500}'|["'][^"'\r\n]{8,}["'])`, "gi");
// References to a value rather than the value: ${NAME}, %NAME%, <name>, ***, env lookups and function calls.
const NOT_VALUE = String.raw`(?!\[redacted\]|=|\$[({a-z_]|%[a-z_]{1,60}%|<[^>\s]{1,60}>|\{\{|\*{3}|` +
  String.raw`(?:process\.env|import\.meta|os\.(?:environ|getenv))\b|[\w.$]{1,100}\()`;
// Ordinary words follow "token:" in prose, so an unquoted value needs a digit unless it's written as NAME=value.
const UNQUOTED = new RegExp(
  ASSIGN + String.raw`["'\x60]?${NOT_VALUE}(?:(?<==)|(?=[^\s"'\x60]{0,200}\d))[^\s"'\x60]{8,}["'\x60]?`, "gi");
// A length such as 8-12 describes a password.
const NOT_RANGE = String.raw`(?!\d{1,3}[-\u2013]\d{1,3}(?!\S))`;
// Passwords are often short. A digit is needed here even after =.
const SHORT = new RegExp(
  assign(PASSWORD) + String.raw`["'\x60]?${NOT_VALUE}${NOT_RANGE}(?=[^\s"'\x60]{0,200}\d)[^\s"'\x60]{4,}["'\x60]?`, "gi");
// In a table the value stands in the cell after the name. Other lines with a pipe are often shell commands.
const TABLE_ROW = /^[ \t>]*\|.*$/gm;
const CELL_CHAR = String.raw`(?:[^\s|\\]|\\\|?)`;
const CELL = new RegExp(String.raw`(${PASSWORD}["'\x60*_:=]{0,5}${GAP}\|${GAP})["'\x60*_]{0,3}` +
  String.raw`${NOT_VALUE}${NOT_RANGE}(?=${CELL_CHAR}{0,200}\d)${CELL_CHAR}{4,}`, "gi");
// Up to the last @ before a slash, because a password may hold one itself.
const URL_PASSWORD = new RegExp(String.raw`(:\/\/[^\s/:@]{0,200}:)${NOT_VALUE}[^\s/]{1,200}(?=@)`, "gi");
const AUTHORIZATION = new RegExp(
  String.raw`(\bbearer[ \t]+|\bauthorization["']?${GAP}[:=]${GAP}["']?basic[ \t]+)` +
  String.raw`(?=[\w.~+/=-]{0,200}\d)[\w.~+/=-]{16,}`, "gi");

/** Length of the private key at the start of the text. */
function keyLength(text) {
  const end = KEY_END.exec(text);
  if (end) return end.index + end[0].length;
  // The end is missing, so drop the rest of the line and the lines that can belong to a key.
  const [first, ...lines] = text.split("\n");
  let length = first.length;
  let at = length;
  for (const line of lines) {
    const content = line.replace(/^[\s>]+/, "").trim();
    if (!KEY_BODY.test(content)) break;
    at += 1 + line.length;
    if (content) length = at;
  }
  return length;
}

function redactKeys(text) {
  const starts = [...text.matchAll(KEY_START)].map(match => match.index);
  if (!starts.length) return text;
  return text.slice(0, starts[0]) + starts.map((start, i) => {
    const part = text.slice(start, starts[i + 1]);
    return REDACTED + part.slice(keyLength(part));
  }).join("");
}

// A plain pattern would rescan a long run from every "eyJ" in it.
function redactWebToken(run) {
  const at = run.indexOf("eyJ");
  return at >= 0 && /^eyJ[\w-]+\.[\w-]+\.[\w-]/.test(run.slice(at)) ? run.slice(0, at) + REDACTED : run;
}

/** Replaces whatever looks like a secret and keeps the text around it. Redacting twice changes nothing more. */
export function redact(text) {
  let result = redactKeys(text);
  for (const pattern of [QUOTED, UNQUOTED, SHORT, URL_PASSWORD, AUTHORIZATION]) {
    result = result.replace(pattern, "$1" + REDACTED);
  }
  result = result.replace(TABLE_ROW, row => row.replace(CELL, "$1" + REDACTED));
  for (const pattern of TOKENS) result = result.replace(pattern, REDACTED);
  return result.replace(DOTTED, redactWebToken);
}

export const hasSecret = text => redact(text) !== text;
