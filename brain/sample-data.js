// Made-up notes, loaded only when the page has no server. The server gives the same shape.
(Brain => {
  "use strict";

  const SEED = 20417;
  const DAY = 86400000;
  const NEWEST = Date.UTC(2026, 11, 29);

  // id, name, note count besides cards, purpose, stack, folders, topics
  const PROJECTS = [
    ["sera-izleme", "Sera İzleme", 28,
      "Seradaki sıcaklık, nem ve toprak ölçümlerini toplar; eşik aşılınca haber verir. Tek kişilik kullanım için, bulut hesabı gerektirmez.",
      "Python 3.12, SQLite, küçük bir web arayüzü. Ölçümler seri port üzerinden gelir.",
      "olcum/ okuma ve kayıt, uyari/ eşik kuralları, arayuz/ sayfalar, testler/ örnek ölçümlerle testler.",
      ["Sensör okuma", "Eşik uyarıları", "Sulama takvimi", "Günlük grafik", "Ölçüm kaydı", "Seri bağlantı", "Haftalık özet", "Ayar sayfası"]],
    ["nobet-cizelgesi", "Nöbet Çizelgesi", 24,
      "Küçük ekipler için aylık nöbet listesi çıkarır. İzinleri ve arka arkaya nöbet yasağını dikkate alır.",
      "TypeScript, Node.js, PostgreSQL. Arayüz sunucuda üretilen HTML, az miktarda betik.",
      "src/kurallar dağıtım kuralları, src/sayfalar arayüz, goc/ veritabanı geçişleri.",
      ["Dağıtım kuralı", "İzin girişi", "Takvim görünümü", "Yazdırma sayfası", "Ekip listesi", "Nöbet değişimi", "Bildirimler", "Resmî tatiller"]],
    ["tarif-defteri", "Tarif Defteri", 21,
      "Aile tariflerini saklar, kişi sayısına göre ölçüleri yeniden hesaplar ve alışveriş listesi çıkarır.",
      "Kotlin, Jetpack Compose, Room. Veriler telefonda kalır; yedek tek dosyadır.",
      "app/ekranlar, app/veri, app/hesap ölçü dönüşümleri, ornekler/ deneme tarifleri.",
      ["Ölçü dönüşümü", "Tarif arama", "Alışveriş listesi", "Fotoğraf ekleme", "Yedek dosyası", "Pişirme sayacı", "Etiketler", "Karanlık tema"]],
    ["depo-sayimi", "Depo Sayımı", 19,
      "Barkod okuyucu ile sayım yapar, eksik ve fazla ürünleri raporlar. Bağlantı yokken de çalışır.",
      "Go, SQLite, HTMX. Tek çalıştırılabilir dosya olarak dağıtılır.",
      "sayim/ sayım akışı, esitleme/ çevrimdışı kuyruk, rapor/ çıktılar, web/ şablonlar.",
      ["Barkod okuma", "Fark raporu", "Çevrimdışı kuyruk", "Ürün aktarımı", "Raf düzeni", "Sayım oturumu", "Tablo dışa aktarımı", "Kullanıcı rolleri"]],
    ["bisiklet-rotalari", "Bisiklet Rotaları", 16,
      "Kaydedilen turları haritada gösterir, eğimi ve molaları özetler, benzer rotaları önerir.",
      "Rust ile yazılmış işleme aracı, arayüzde düz JavaScript ve canvas.",
      "isleme/ iz dosyaları, harita/ çizim, veri/ örnek turlar.",
      ["Eğim profili", "Harita çizimi", "İz dosyası okuma", "Mola tespiti", "Rota benzerliği", "Mesafe hesabı", "Tur arşivi", "Hız grafiği"]],
    ["podcast-arsivi", "Podcast Arşivi", 14,
      "Dinlenen bölümleri ve alınan notları bir arada tutar; not içinden bölümün ilgili dakikasına döner.",
      "Swift, SwiftUI. Bölüm listesi beslemelerden okunur, notlar yerel dosyadadır.",
      "Kaynak/Oynatici, Kaynak/Notlar, Kaynak/Besleme, Testler.",
      ["Bölüm notları", "Besleme okuma", "Oynatma konumu", "İndirme sırası", "Bölüm arama", "Uyku zamanlayıcısı", "Dinleme geçmişi", "Kapak görselleri"]],
  ];

  // title, text, tag
  const LESSONS = [
    ["saat dilimi kayması", "Kayıtlar yerel saatle yazıldığı için gece yarısından sonraki veriler önceki güne düştü. Saati UTC olarak saklayıp yalnız gösterirken çevirmek sorunu çözdü.", "tarih"],
    ["büyük İ ile arama bozuluyor", "Varsayılan küçük harf dönüşümü İ harfini iki karaktere çeviriyordu. Dönüşümü tek bir yardımcı işlevde topladık ve İ, I, ı, i için test ekledik.", "türkçe"],
    ["test tek başına geçiyor, birlikte kalıyor", "İki test aynı geçici dosyayı kullanıyordu. Her teste ayrı klasör vermek yeterli oldu; bekleme süresi eklemek işe yaramadı.", "test"],
    ["ilk açılışta boş ekran", "Veri gelmeden önce liste boş sayılıyor ve ekran öyle kalıyordu. Yükleniyor durumu ile boş durumu birbirinden ayırdık.", "arayüz"],
    ["yarım kalan dosya", "Yazma sırasında kapanınca dosya bozuluyordu. Önce geçici dosyaya yazıp sonra adını değiştirmek kesin çözüm oldu.", "dosya"],
    ["aynı kayıt iki kez ekleniyor", "Düğmeye hızlı basınca iki istek gidiyordu. Düğmeyi kilitlemek yetmedi; kayda benzersiz anahtar ekleyince düzeldi.", "veri"],
    ["yavaşlayan liste", "Her satır için ayrı sorgu çalışıyordu. Tek sorguda birleştirince bekleme gözle görülür biçimde kayboldu.", "hız"],
    ["Windows'ta bulunamayan yol", "Yol parçaları elle birleştirilmişti ve boşluklu klasörlerde kırılıyordu. Yolu kitaplık işleviyle kurup argüman olarak geçirdik.", "dosya"],
    ["virgüllü sayı yanlış okunuyor", "Türkçe biçimde 12,5 yazılınca 125 olarak kaydediliyordu. Girişte ayraç denetimi yapıp belirsiz değeri kullanıcıya soruyoruz.", "türkçe"],
  ];
  const DECISIONS = [
    ["yerel veri kullanılacak", "Veriler cihazda kalacak, hesap açtırmayacağız. Eşitleme isteyen çıkarsa ayrı bir adım olarak ele alınır.", "veri"],
    ["ek kitaplık yok", "Gereken iş kırk satırla çözülüyor. Yeni bağımlılık eklemek yerine küçük bir yardımcı yazıp testini koyduk.", "bağımlılık"],
    ["tek ekranda düzenleme", "Ayrı düzenleme sayfası yerine satırın içinde düzenlenecek. Denemede iki adım kısaldı ve geri dönüş karışıklığı bitti.", "arayüz"],
    ["silme yerine arşiv", "Yanlış silme geri alınamıyordu. Kayıtlar arşive taşınacak, kalıcı silme ayrı ve onaylı olacak.", "veri"],
    ["tarihler UTC saklanacak", "Saklama UTC, gösterim yerel saat. Dışa aktarılan dosyada saat dilimi açıkça yazılacak.", "tarih"],
    ["önce klavye akışı", "En sık yapılan iş fareye dokunmadan bitmeli. Kısayollar görünür olacak, gizli hareket eklenmeyecek.", "arayüz"],
    ["özet günde bir kez", "Anlık bildirim yorucu bulundu. Acil olmayanlar tek özet hâlinde akşam gidecek.", "bildirim"],
    ["ölçmeden hızlandırma yok", "Önce gerçek veriyle süre ölçülecek. Kullanıcının fark etmediği gecikme için kod karmaşıklaştırılmayacak.", "hız"],
    ["küçük sürümler", "Her sürüm tek konu taşıyacak. Sorun çıkarsa geri almak kolay olsun diye veri değişikliği ayrı yayımlanacak.", "yayın"],
  ];
  const SESSIONS = [
    ["ilk taslak", "Gereksinimleri sıraladık, en küçük çalışan hâli çıkardık. Ayrıntılı seçenekler sonraya kaldı.", "plan"],
    ["hata ayıklama", "Sorunu küçük bir örnekle yeniden ürettik. Neden bulununca düzeltme üç satır sürdü, ardından test eklendi.", "test"],
    ["ekran düzeni üzerinde çalışma", "Dar ekranda taşan bölümler toplandı, boş durum metni yazıldı. Yazı boyutları ortak ölçeğe bağlandı.", "arayüz"],
    ["testlerin tamamlanması", "Eksik kalan sınır durumları eklendi: boş giriş, çok uzun ad ve geçersiz tarih.", "test"],
    ["veri geçişi", "Eski kayıtlar yeni biçime taşındı. Önce kopya üzerinde denendi, sayılar karşılaştırıldı.", "veri"],
    ["hız ölçümü", "Beş yüz kayıtla süre ölçüldü. En büyük payın sıralamada olduğu görüldü ve sıralama veritabanına bırakıldı.", "hız"],
    ["kod gözden geçirme", "İki tekrar eden bölüm birleştirildi, kullanılmayan ayar kaldırıldı. Davranış değişmedi.", "bakım"],
    ["metinlerin sadeleştirilmesi", "Hata iletileri ne olduğunu ve ne yapılacağını söyleyecek biçimde yeniden yazıldı.", "türkçe"],
    ["sürüm hazırlığı", "Değişiklik listesi yazıldı, temiz kurulum denendi. Bir eksik izin son anda bulundu.", "yayın"],
    ["geri bildirim turu", "Üç kişinin denemesi izlendi. İkisi aynı düğmeyi aradı; düğme listenin üstüne alındı.", "arayüz"],
    ["dışa aktarma denemesi", "Çıktı iki farklı programda açıldı. Türkçe karakterler için kodlama işareti eklendi.", "dosya"],
    ["bildirim akışı", "Yinelenen iletiler birleştirildi ve sessiz saat ayarı eklendi. Uyarının nedeni iletinin içinde yazıyor.", "bildirim"],
    ["yarım işlerin toparlanması", "Açık kalan maddeler gözden geçirildi; dördü bitirildi, ikisinden vazgeçildi.", "plan"],
  ];
  const GENERAL = [
    ["Hata iletisini sonuna kadar oku", "Asıl neden çoğu zaman ilk satırda değil, zincirin sonunda yazıyor.", "test"],
    ["Önce sorunu yeniden üret", "Üretemediğin hatayı düzelttiğini de bilemezsin. Küçük örnek, düzeltmeden önce gelir.", "test"],
    ["Aynı düzeltme iki kez tutmadıysa dur", "Üçüncü denemeden önce varsayımı yaz ve onu sına.", "plan"],
    ["Geçici dosya adları çakışabilir", "Koşut çalışan işler aynı adı seçebilir. Ada süreç numarası ya da rastgele bir parça ekle.", "dosya"],
    ["Türkçe büyük harf dönüşümü", "I ile ı, İ ile i eşleşir. Dil belirtilmeden yapılan dönüşüm aramayı bozar.", "türkçe"],
    ["Yaz saati geçişinde gün 24 saat değildir", "Tarihe saniye ekleyerek ertesi günü bulma; takvim işlevini kullan.", "tarih"],
    ["Önbelleği temizlemek çözüm değildir", "Temizleyince düzelen hata geri gelir. Neyin eskidiğini bul.", "hız"],
    ["Yedeği geri yükleyerek dene", "Geri yüklenmemiş yedek, yedek sayılmaz.", "veri"],
    ["Satır sonu farkı bütün dosyayı değişmiş gösterir", "Depoda satır sonunu sabitle, düzenleyiciye bırakma.", "dosya"],
    ["Boş durumu baştan tasarla", "Yeni kullanıcı uygulamayı ilk kez boş görür. Ne yapacağını orada söyle.", "arayüz"],
    ["Bağımlılık eklemeden önce bak", "Dilin kendi kitaplığı işi görüyor olabilir.", "bağımlılık"],
    ["Ölçmeden hız tahmini yapma", "Yavaş sanılan yer genellikle yavaş olan yer değildir.", "hız"],
    ["Uzun metinle dene", "Kısa örnekte düzgün duran satır, gerçek adlarla taşar.", "arayüz"],
    ["Bir seferde tek değişiklik", "İki şeyi birden değiştirince hangisinin işe yaradığı anlaşılmaz.", "plan"],
    ["Günlüğe gizli bilgi yazma", "Hata ayıklarken eklenen satır unutulur ve kayıtlarda kalır.", "veri"],
    ["Sıralama her yerde aynı değildir", "Ç, Ğ, Ö, Ş ve Ü için dil belirterek sırala.", "türkçe"],
    ["Bildirim, eylem istemiyorsa özet olsun", "Her olay için ileti gönderilince önemli olan da okunmaz.", "bildirim"],
    ["Geri alma yolunu yayından önce yaz", "Sorun anında plan yapılmaz, hazır plan uygulanır.", "yayın"],
    ["Zaman aşımı koymadan bekleme", "Yanıt gelmeyen istek, uygulamayı sessizce kilitler.", "hız"],
    ["Klavye ile baştan sona gez", "Odak kayboluyorsa ekran okuyucu kullanan biri orada kalır.", "arayüz"],
    ["Testin kaldığını bir kez gör", "Hiç kalmamış test yanlış şeyi sınıyor olabilir.", "test"],
    ["Sürüm notunu kullanıcı için yaz", "Neyin değiştiğini değil, ne işe yaradığını anlat.", "yayın"],
  ];

  let state = SEED;
  function random() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const pick = list => list[Math.floor(random() * list.length)];
  const day = age => new Date(NEWEST - Math.floor(age) * DAY).toISOString().slice(0, 10);

  const notes = [];
  const links = [];
  function add(type, project, title, text, source, age, tags) {
    const note = { id: "n" + (notes.length + 1), type, project, title, text, source, date: day(age), tags };
    notes.push(note);
    return note;
  }
  const link = (from, to, reason) => links.push({ from: from.id, to: to.id, reason });

  PROJECTS.forEach(([id, name, count, purpose, stack, folders, topics], p) => {
    const card = "kartlar/" + id + ".md";
    const cards = [
      ["Ne işe yarar", purpose],
      ["Teknoloji", stack],
      ["Klasörler", folders],
      ["Kod biçimi", "Adlar kısa ve Türkçe karaktersiz, yorumlar yalnız nedeni anlatır. Yeni dosyada en yakın benzer dosya örnek alınır."],
      ["Test komutları", "Testler tek komutla çalışır ve ağ gerektirmez. Yeni davranış testiyle birlikte gelir."],
      ["Kararlar", "Alınan kararların kısa listesi. Yenisi eskisini geçersiz kılıyorsa eskisinin yanına yazılır."],
    ].map(([title, text]) => add("card", id, name + ": " + title, text, card, 4 + random() * 40, ["kart"]));
    cards.slice(1).forEach(note => link(cards[0], note, "Aynı proje kartı"));

    const byTopic = {};
    const used = { lesson: p, decision: p * 2, session: p * 3 };
    for (let i = 0; i < count; i += 1) {
      const type = ["session", "decision", "session", "lesson"][i % 4];
      const list = { lesson: LESSONS, decision: DECISIONS, session: SESSIONS }[type];
      const [title, text, tag] = list[used[type]++ % list.length];
      const topic = topics[(i * 3 + p) % topics.length];
      const source = type === "session" ? "oturumlar/" + id + "/" + (1000 + Math.floor(random() * 9000))
        : type === "lesson" ? "dersler/" + tag + ".md" : card;
      const note = add(type, id, topic + ": " + title, text, source, 1 + random() * random() * 330, [tag]);
      if (byTopic[topic]) link(byTopic[topic], note, "Aynı konu: " + topic);
      byTopic[topic] = note;
      if (type === "decision") link(cards[5], note, "Kartta geçiyor");
      else if (random() < 0.3) link(cards[1 + Math.floor(random() * 4)], note, "Karttaki bilgi kullanıldı");
    }
  });

  const placed = notes.filter(note => note.type !== "card");
  for (const [title, text, tag] of GENERAL) {
    const lesson = add("lesson", null, title, text, "dersler/genel.md", 3 + random() * 300, [tag]);
    const related = placed.filter(note => note.tags[0] === tag);
    const first = pick(related);
    link(lesson, first, "Ortak etiket: " + tag);
    const second = pick(related);
    if (second !== first && random() < 0.6) link(lesson, second, "Bu ders burada işe yaradı");
    const sibling = notes.find(note => note.project === null && note !== lesson && note.tags[0] === tag);
    if (sibling) link(sibling, lesson, "Ortak etiket: " + tag);
  }
  for (let i = 0; i < 16; i += 1) {
    const from = pick(placed);
    const to = pick(placed.filter(note => note.project !== from.project && note.tags[0] === from.tags[0]).concat(from));
    if (to !== from) link(from, to, "Ortak etiket: " + from.tags[0]);
  }

  const projects = PROJECTS.map(([id, name]) => ({ id, name }));

  // The demonstration of index.html#demo: an empty brain, two projects, a search and an opened note. Each step waits and
  // then hands the page an event as the server would; `graph` is what the server would answer from then on.
  function sampleDemo() {
    const graphOf = count => {
      const joined = projects.slice(0, count);
      const kept = notes.filter(note => count && (note.project === null || joined.some(({ id }) => id === note.project)));
      const ids = new Set(kept.map(note => note.id));
      return { projects: joined, notes: kept, links: links.filter(({ from, to }) => ids.has(from) && ids.has(to)) };
    };
    const [empty, one, two] = [0, 1, 2].map(graphOf);
    const grow = (before, after) => ({
      kind: "grow", project: after.projects.at(-1).name, total: after.notes.length,
      added: after.notes.filter(note => !before.notes.includes(note)).map(note => note.id),
    });
    // Long enough to watch every note arrive and to read the line that says so.
    const watched = event => Math.round(Brain.growth.lasts(event.added.length) * 1000) + 4000;
    const [first, second] = [grow(empty, one), grow(one, two)];
    const found = two.notes.filter(note => note.project && note.tags[0] === "test").map(note => note.id);
    return {
      start: empty,
      steps: [
        { wait: 5000, graph: one, event: first },
        { wait: watched(first), graph: two, event: second },
        { wait: watched(second), event: { kind: "search", query: "test", results: found.slice(0, 20), total: found.length } },
        { wait: 11000, event: { kind: "show", id: found[0] } },
      ],
    };
  }

  Brain.sampleData = { projects, notes, links };
  Brain.sampleDemo = sampleDemo;
})(globalThis.Brain ??= {});
