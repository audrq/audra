// Every text of the interface. Both languages must have the same keys.
(Brain => {
  "use strict";

  const STRINGS = {
    tr: {
      pageTitle: "Audra beyin",
      skyLabel: "Notların galaksi görünümü. Ok tuşları döndürür, artı ve eksi yakınlaştırır, sıfır başa döner. Notlara arama listesinden de ulaşılır.",
      namesLabel: "Projeler",
      search: "Notlarda ara",
      clear: "Temizle",
      results: "Sonuçlar",
      legend: "Not türleri",
      reset: "Görünümü sıfırla",
      pause: "Hareketi durdur",
      resume: "Hareketi başlat",
      close: "Kapat",
      sample: "Örnek veri",
      loose: "Genel dersler",
      untitled: "Başlıksız not",
      browse: "Bir küme seçin ya da yazmaya başlayın",
      found: n => n + " sonuç",
      foundSome: (n, shown) => n + " sonuçtan ilk " + shown + " tanesi",
      inScope: n => n + " not",
      none: query => "“" + query + "” için sonuç yok. Daha kısa bir sözcük deneyin.",
      searching: "Aranıyor…",
      searchSlow: "Sunucu yavaş yanıt veriyor, bekleniyor…",
      searchLocal: "Sunucu yanıt vermedi; yalnız bu sayfadaki notlarda arandı.",
      newNotes: "Yeni notlar var; görmek için sayfayı yenileyin.",
      more: n => n + " not daha göster",
      leaveScope: name => name + " kümesinden çık",
      project: "Proje",
      date: "Tarih",
      source: "Kaynak",
      noDate: "Tarihsiz",
      tags: "Etiketler",
      textCut: "Metnin yalnız başı gösteriliyor.",
      textLoading: "Metnin tamamı yükleniyor…",
      textFailed: "Metnin tamamı yüklenemedi. Yeniden denemek için notu tekrar açın.",
      textGone: "Bu not artık dizinde yok. Sayfayı yenileyin.",
      links: n => (n ? "Bağlı notlar (" + n + ")" : "Bağlı not yok"),
      reference: "Doğrudan bağlantı",
      mentions: name => name + " adı geçiyor",
      sharedTag: tag => "Ortak etiket: " + tag,
      types: { card: "Kart", lesson: "Ders", decision: "Karar", session: "Oturum" },
      reload: "Yeniden dene",
      notices: {
        waiting: ["Notlar bekleniyor", "Sunucu yavaş yanıt veriyor. Büyük bir beynin ilk açılışı biraz sürebilir."],
        empty: ["Beyin şimdilik boş", "Bir projede /audra:introduce ile kart, /audra:lessons ile ders ekleyin. Sonra /audra:brain ile yeniden açın."],
        expired: ["Bağlantının süresi doldu", "Açılış bağlantısı kısa ömürlüdür ve bir kez çalışır. Claude Code içinde /audra:brain komutunu yeniden çalıştırın."],
        stopped: ["Sunucu durmuş", "Claude Code içinde /audra:brain komutunu yeniden çalıştırın."],
        slow: ["Sunucu yanıt vermedi", "Yeniden deneyin. Sorun sürerse Claude Code içinde /audra:brain komutunu yeniden çalıştırın."],
        failed: ["Notlar yüklenemedi", "Sunucu bir hata bildirdi. Yeniden deneyin. Sorun sürerse /audra:brain komutunu yeniden çalıştırın."],
      },
    },
    en: {
      pageTitle: "Audra brain",
      skyLabel: "Your notes as a galaxy. Arrow keys turn it, plus and minus zoom, zero resets the view. The search list also reaches every note.",
      namesLabel: "Projects",
      search: "Search notes",
      clear: "Clear",
      results: "Results",
      legend: "Note types",
      reset: "Reset view",
      pause: "Pause motion",
      resume: "Resume motion",
      close: "Close",
      sample: "Sample data",
      loose: "General lessons",
      untitled: "Untitled note",
      browse: "Pick a cluster or start typing",
      found: n => n + (n === 1 ? " result" : " results"),
      foundSome: (n, shown) => "First " + shown + " of " + n + " results",
      inScope: n => n + (n === 1 ? " note" : " notes"),
      none: query => "Nothing found for “" + query + "”. Try a shorter word.",
      searching: "Searching…",
      searchSlow: "The server is slow to answer, still waiting…",
      searchLocal: "The server didn't answer, so only the notes on this page were searched.",
      newNotes: "There are new notes. Reload the page to see them.",
      more: n => "Show " + n + " more",
      leaveScope: name => "Leave the " + name + " cluster",
      project: "Project",
      date: "Date",
      source: "Source",
      noDate: "No date",
      tags: "Tags",
      textCut: "Only the start of the text is shown.",
      textLoading: "Loading the full text…",
      textFailed: "The full text couldn't be loaded. Open the note again to retry.",
      textGone: "This note is no longer in the index. Reload the page.",
      links: n => (n ? "Linked notes (" + n + ")" : "No linked notes"),
      reference: "Direct link",
      mentions: name => "Mentions " + name,
      sharedTag: tag => "Shared tag: " + tag,
      types: { card: "Card", lesson: "Lesson", decision: "Decision", session: "Session" },
      reload: "Try again",
      notices: {
        waiting: ["Waiting for your notes", "The server is slow to answer. A large brain can take a moment to open for the first time."],
        empty: ["The brain is empty for now", "Add a project card with /audra:introduce or a lesson with /audra:lessons. Then open it again with /audra:brain."],
        expired: ["This link has expired", "The opening link is short-lived and works once. Run /audra:brain in Claude Code again."],
        stopped: ["The server has stopped", "Run /audra:brain in Claude Code again."],
        slow: ["The server didn't answer", "Try again. If it keeps happening, run /audra:brain in Claude Code again."],
        failed: ["The notes couldn't be loaded", "The server reported an error. Try again. If it keeps happening, run /audra:brain again."],
      },
    },
  };

  const pickLanguage = wanted => (/^tr\b/i.test(wanted || "") ? "tr" : "en");

  // The server gives its reasons in English.
  function reasonText(reason, t) {
    const text = String(reason || "");
    if (text === "reference") return t.reference;
    if (text.startsWith("mentions ")) return t.mentions(text.slice(9));
    return text.startsWith("tag: ") ? t.sharedTag(text.slice(5)) : text;
  }

  Brain.strings = { STRINGS, pickLanguage, reasonText };
})(globalThis.Brain ??= {});
