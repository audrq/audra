import assert from "node:assert/strict";
import test from "node:test";
import { REDACTED, hasSecret, redact } from "../scripts/secrets.mjs";

// Fake secrets are put together here, because the release test and secret scanners read this file.
const mixed = (length, start = "") => (start + "a1B2c3D4e5".repeat(20)).slice(0, length);
const marker = (edge, kind = "RSA ") => "-----" + edge + " " + kind + "PRIVATE " + "KEY-----";
const body = Array.from({ length: 4 }, (_, i) => mixed(64, "MII" + i)).concat("Qk9+/w==").join("\n");
const at = "@";

function cleans(text, secret, expected) {
  const result = redact(text);
  assert.ok(!result.includes(secret), text + " -> " + result);
  assert.ok(result.includes(REDACTED), text);
  if (expected !== undefined) assert.equal(result, expected);
  assert.equal(hasSecret(text), true, text);
  assert.equal(redact(result), result, "redacting twice changed: " + result);
  assert.equal(hasSecret(result), false, result);
}

test("known token formats are found and the text around them stays", () => {
  const tokens = [
    "sk-" + mixed(24), "sk-ant-" + mixed(30), "sk_live_" + mixed(24), "ghp_" + mixed(36), "github_pat_" + mixed(40),
    "AKIA" + "A1B2C3D4E5F6G7H8", "ASIA" + "A1B2C3D4E5F6G7H8", "AIza" + mixed(35), "xoxb-" + mixed(30),
    "glpat-" + mixed(20), "npm_" + mixed(36), "hf_" + mixed(34),
    "eyJ" + mixed(20) + "." + mixed(30) + "." + mixed(43),
  ];
  for (const token of tokens) {
    cleans(`Use ${token} here`, token, `Use ${REDACTED} here`);
    cleans(`(${token})`, token, `(${REDACTED})`);
  }
  cleans("Authorization: Bearer " + mixed(24), mixed(24), "Authorization: Bearer " + REDACTED);
  cleans("Authorization: Basic " + mixed(24), mixed(24), "Authorization: Basic " + REDACTED);
});

test("quoted values are found in code, JSON and escaped JSON", () => {
  const value = "correct horse battery";
  cleans(`password = "${value}"`, value, "password = " + REDACTED);
  cleans(`"api_key": '${value}', "next": 1`, value, `"api_key": ${REDACTED}, "next": 1`);
  cleans(`{"token":"${value}"}`, value, `{"token":${REDACTED}}`);
  cleans(`const secret = "it's ${value}";`, value, `const secret = ${REDACTED};`);
  cleans(`password: "ab\\"${value}"`, value, "password: " + REDACTED);
  cleans(`{\\"password\\": \\"${value}\\", \\"user\\": \\"bob\\"}`, value,
    `{\\"password\\": ${REDACTED}, \\"user\\": \\"bob\\"}`);
});

test("unquoted values are found in settings, Markdown and addresses", () => {
  const value = mixed(12);
  cleans("DB_PASSWORD=" + value, value, "DB_PASSWORD=" + REDACTED);
  cleans("PASSWORD=" + "correcthorse", "correcthorse", "PASSWORD=" + REDACTED);
  cleans(`password: ${value}\nnext: line`, value, `password: ${REDACTED}\nnext: line`);
  cleans(`- **Password:** ${value} for the test server`, value, `- **Password:** ${REDACTED} for the test server`);
  cleans("Token: \x60" + value + "\x60", value, "Token: " + REDACTED);
  cleans("AWS_SECRET_ACCESS_KEY = " + value, value);
  cleans("Server=db;Pwd=" + value, value);
  for (const name of ["Şifre", "şifre", "Sifre", "Şifre".normalize("NFD"), "Parola"]) {
    cleans(`${name}: ${value}`, value, `${name}: ${REDACTED}`);
  }
  cleans("postgres://app:" + "pa-ss" + at + "db.example/x", "pa-ss", `postgres://app:${REDACTED}${at}db.example/x`);
});

test("private keys are removed as whole blocks", () => {
  for (const kind of ["", "RSA ", "OPENSSH ", "ENCRYPTED "]) {
    const key = [marker("BEGIN", kind), body, marker("END", kind)].join("\n");
    cleans(`before\n${key}\nafter`, "Qk9+/w==", `before\n${REDACTED}\nafter`);
    cleans(`before\r\n${key.replace(/\n/g, "\r\n")}\r\nafter`, "Qk9+/w==", `before\r\n${REDACTED}\r\nafter`);
    cleans(`{"key": "${key.replace(/\n/g, "\\n")}"}`, "Qk9+/w==");
  }
  const two = [marker("BEGIN"), body, marker("END")].join("\n");
  cleans(`${two}\nbetween\n${two}`, "MII", `${REDACTED}\nbetween\n${REDACTED}`);
});

test("a private key without its end takes its body and nothing after it", () => {
  const headers = "Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n";
  const rest = "\n\n## Next lesson\n\nStill here.";
  cleans(marker("BEGIN") + "\n" + body + rest, "MII", REDACTED + rest);
  cleans(marker("BEGIN") + "\n" + headers + body + rest, "MII", REDACTED + rest);
  cleans(marker("BEGIN") + " " + body.replace(/\n/g, " ") + rest, "MII", REDACTED + rest);
  // The end that follows belongs to the second key.
  const second = [marker("BEGIN"), body, marker("END")].join("\n");
  cleans(marker("BEGIN") + "\n" + body + "\n\nBetween the two.\n" + second, "MII", `${REDACTED}\n\nBetween the two.\n${REDACTED}`);
});

test("ordinary notes stay as they are", () => {
  for (const text of [
    "", "The token expires after 60 seconds.", "Token: required for every request", "password: never write it down",
    "Secret: see the README", "max_tokens = 100000000", "tokenizer: version2024a", "const token = readToken(file1);",
    "PASSWORD=${DB_PASSWORD_1}", "password: $DB_PASSWORD_1", "PASSWORD=%DB_PASSWORD%", "token=<your-token-1>", "password: ********1",
    "token = process.env.API_TOKEN_1", "if (token === expected1234) return;", "PWD=/home1/projects",
    "task-management-for-everyone", "eyJ is how a web token starts", "a.b.c and 1.2.3", "http://127.0.0.1:8080/path",
    "https://example.com:443/a", "- 2026-12-31: Keep the public key next to the certificate.", "Bearer of good news",
    "-----BEGIN PUBLIC " + "KEY-----",
  ]) {
    assert.equal(redact(text), text);
    assert.equal(hasSecret(text), false, text);
  }
});

test("hostile input finishes", () => {
  // Quadratic work on these would run for minutes, so finishing at all is the check.
  const size = 1_000_000;
  const fill = part => part.repeat(Math.ceil(size / part.length));
  for (const part of ["a", "1", " ", "\n", "=", "\"", "\\", "eyJ", "eyJ.", "_eyJ", "sk-", "a.", "password", "password=", "password=\"",
    "password=\\\"", "password='\"", "password ", "password: a", "token:\t", "://", "://a:", "bearer ", "authorization: basic ",
    "xoxb-", "-----BEGIN ", marker("BEGIN"), marker("BEGIN") + "\n", marker("END")]) {
    const text = fill(part);
    assert.equal(typeof redact(text), "string");
  }
  const key = marker("BEGIN") + "\n";
  for (const text of [key + fill("\n"), key + fill(" ") + "x y", key + fill("A") + "!", "password" + fill(" ") + "x",
    "password=" + fill("a"), "password=\"" + fill("a"), "-----BEGIN" + fill(" PRIVATE")]) {
    assert.equal(typeof redact(text), "string");
  }
});
