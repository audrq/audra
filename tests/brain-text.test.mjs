import assert from "node:assert/strict";
import test from "node:test";
import { fold, words } from "../scripts/brain/text.mjs";

const list = text => words(text).map(({ word }) => word);
const originals = text => words(text).map(({ start, end }) => text.slice(start, end));

test("the four Turkish i forms, accents and decomposed letters fold alike", () => {
  assert.deepEqual(["İ", "I", "ı", "i"].map(fold), ["i", "i", "i", "i"]);
  assert.equal(fold("ŞİFRE"), "sifre");
  assert.equal(fold("çğıöşü ÇĞIÖŞÜ"), "cgiosu cgiosu");
  assert.equal(fold("Şifre".normalize("NFD")), fold("Şifre".normalize("NFC")));
  assert.equal(fold("Café"), "cafe");
  assert.equal(fold(""), "");
});

test("offsets point at the original text even when folding changes the length", () => {
  const text = "İİİ, " + "şifre".normalize("NFD") + " 😀 ISPARTA'nın";
  assert.deepEqual(list(text), ["iii", "sifre", "isparta", "nin"]);
  assert.deepEqual(originals(text), ["İİİ", "şifre".normalize("NFD"), "ISPARTA", "nın"]);
});

test("names are listed whole and by their parts", () => {
  assert.deepEqual(list("planGate"), ["plangate", "plan", "gate"]);
  assert.deepEqual(originals("a planGate"), ["a", "planGate", "plan", "Gate"]);
  assert.deepEqual(list("HTMLPage"), ["htmlpage", "html", "page"]);
  assert.deepEqual(list("kararDefteriİçin"), ["karardefteriicin", "karar", "defteri", "icin"]);
  assert.deepEqual(list("kararÖzeti".normalize("NFD")), ["kararozeti", "karar", "ozeti"]);
  assert.deepEqual(list("sha256Hash"), ["sha256hash", "sha256", "hash"]);
  assert.deepEqual(list("max_retry_count"), ["max_retry_count", "max", "retry", "count"]);
  assert.deepEqual(list("iPhone"), ["iphone", "phone"]);
  assert.deepEqual(list("KARTLAR Kart kart"), ["kartlar", "kart", "kart"]);
});

test("punctuation, Markdown and lone marks aren't words", () => {
  assert.deepEqual(list("__bold__ _it_ **x** ___ -- \u0301 v0.9"), ["bold", "it", "x", "v0", "9"]);
  assert.deepEqual(list("  \n"), []);
  assert.deepEqual(list(""), []);
});

test("long runs finish", () => {
  for (const part of ["a", "_", "a_", "aB", "A", "\u0301", "a\u0301", "A\u0301"]) {
    assert.ok(Array.isArray(words("a" + part.repeat(200_000) + "B")));
  }
});
