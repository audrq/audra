# Audra

[English](README.md)

Audra; Claude Code, Codex ve Antigravity'nin işi planlamasına, her adım için uygun modeli seçmesine ve takıldığında daha önce işe yarayan çözümleri bulmasına yardımcı olur.

Bir dosyanın yerini bulmakla güvenlik incelemesi yapmak aynı özeni gerektirmiyor. Audra, harcanacak çabanın işe göre seçilmesini sağlar. Geçmişte çözdüğünüz bir sorun tekrarlanırsa bütün notlarınızı her sohbete taşımadan ilgili kaydı bulabilirsiniz.

## Kurulum

Claude Code, Codex veya Antigravity'den biri ile Node.js 18 veya üzeri gerekir. Terminalden `node` komutunu çalıştırabiliyor olmanız yeterli. Ek paket kurmanıza gerek yok. Proje kartları için ayrıca Git 2.31 veya üzeri gerekir.

**Windows kullanıyorsanız** başlamadan önce Geliştirici Modu'na bakabilirsiniz. Bu mod, programların yönetici izni olmadan sembolik bağlantı oluşturmasına izin verir. Bazı Git projeleri ve geliştirici araçları buna ihtiyaç duyar. Audra onsuz da çalışır. Açmak için Ayarlar'da "Geliştirici ayarları" diye aratıp Geliştirici Modu'nu etkinleştirin. Bu ayar Windows'un bir korumasını gevşettiği için karar sizin. Audra yalnızca açık olup olmadığını söyler.

### Claude Code

Claude Code'da sırayla şu komutları çalıştırın.

```text
/plugin marketplace add audrq/audra
/plugin install audra@audra
/audra:setup
```

Kurulum komutu henüz görünmüyorsa `/reload-plugins` yazıp tekrar deneyin.

### Codex

Terminalde şu komutları çalıştırın. Ardından yeni bir Codex oturumu açıp Audra'nın setup becerisini çalıştırmasını isteyin.

```sh
codex plugin marketplace add audrq/audra
codex plugin add audra@audra
```

### Antigravity

Depoyu klonlayıp oluşan klasörü kurun. Ardından yeni bir oturum açıp Audra'nın setup becerisini çalıştırmasını isteyin.

```sh
git clone https://github.com/audrq/audra
agy plugin install ./audra
```

## Ayarlar

Audra önce araçların sürümlerini, Windows'ta ayrıca Geliştirici Modu'nu kontrol eder. Sonra şunları adım adım sorar.

1. **Uygulama.** Claude Code, Codex veya Antigravity.
2. **Çalışma biçimi.** `single` seçeneğinde bütün işi oturumun kendisi yapar. `subagents` seçeneğinde iş, alt ajanlara ve diğer araçlarınıza dağıtılır.
3. **Üyelikler.** Claude, Codex, Antigravity (Gemini) ve Command Code'dan hangilerine üyeliğiniz olduğu. Kurulum yaptığınız uygulama her zaman açıktır.
4. **Danışman.** Claude, Codex veya Gemini. Danışman planı inceler ve son kontrolü yapar.
5. **Kontroller.** Yalnızca Claude Code'da sorulur. Aşağıdaki altı kontrolü kapsar.

`subagents` seçeneğinde, hangi işe hangi aracınızın uygun olduğunu gösteren bir çalışan tablosu da oluşturulur. Çalışma biçimi ve danışman her uygulama için ayrı tutulur. Araç listesi, proje kartları ve dersler ortaktır. Audra `CLAUDE.md` ve `settings.json` dosyalarınıza dokunmaz. Seçimlerinizi değiştirmek için kurulumu yeniden çalıştırmanız yeterli.

Danışmanın, çalıştığınız uygulamayla aynı olması gerekmez. Örneğin Codex'te danışman olarak Claude'u seçerseniz Codex, büyük işlerin planını ve sonucunu uygun bir Claude modeline inceletir. Danışman yalnızca görüş bildirir. Küçük işlerde ona başvurulmaz.

## Nasıl çalışır?

- [`/audra:setup`](skills/setup/SKILL.md) tercihlerinizi kaydeder. Ayarları değiştirmek veya kontrolleri kapatmak için aynı komutu yeniden çalıştırın.
- [`/audra:plan`](skills/plan/SKILL.md) isteğinizi netleştirir, işi adımlara böler ve her adım için model ve efor seçer. Büyük işlerde danışmana başvurur, sonucu ana oturum doğrular.
- [`/audra:introduce`](skills/introduce/SKILL.md) projeyi bir kez okur ve proje kartını kaydeder. Çalışanlar projede değişiklik yapmadan önce bu kartı okur.
- [`/audra:lessons`](skills/lessons/SKILL.md) bir sorunla karşılaştığınızda kendi notlarınızda arama yapar ve işe yaradığı doğrulanan çözümleri kaydeder. Defter başlangıçta boştur.

Codex ve Antigravity'de bu becerileri adlarıyla isteyin.

Altı otomatik kontrolü de ayrı ayrı açıp kapatabilirsiniz. Geçerli bir yapılandırma dosyası yoksa hiçbiri devreye girmez. Bu kontroller yalnızca Claude Code'da çalışır. Codex ve Antigravity'de aynı adımları beceriler hatırlatır, ancak hiçbir çağrı engellenmez.

| Kontrol | Ne zaman devreye girer? |
|---|---|
| Plan | Bir alt ajana veya desteklenen bir araca iş vermeden önce plan becerisinin çalıştırılmasını ister. Sohbet bağlamı özetlenince planı yeniden çağırmak gerekir. |
| Model seçimi | Alt ajan için açıkça model seçilmesini ister, `fork` çağrılarını ve Sonnet ile Haiku'nun medium üstü eforla çalışmasını engeller. İlk iki kontrol `web-fetch` ve `claude-code-guide` için geçerli değildir. |
| Ders hatırlatıcısı | 30 dakika içinde aynı program iki kez hata verirse, benzer bir hata tekrarlanırsa veya aynı terminal komutu dört kez çalışırsa deftere bakmayı önerir. |
| Başlık hatırlatıcısı | Claude'a sohbete başlık vermesini hatırlatır. Başlığı fark ettikten sonra her 25 mesajda bir hâlâ uygun olup olmadığını sorar. Sizin seçtiğiniz başlığa dokunmamasını ister. |
| Proje kartı | Git projesinde, kart oluşturulup göreve eklenene kadar dosya değiştirebilen alt ajanları ve Codex, Antigravity, Command Code veya `claude -p` çağrılarını engeller. Salt okunur ajanlar ile Codex'in salt okunur, inceleme ve sürdürme çalışmaları geçer. Diğer araçlar inceleme için de kart ister. |
| Kota kontrolü | Son 30 dakika içinde `scripts/quota.mjs` ayrı olarak çalıştırılmadıysa alt ajanlara veya desteklenen araçlara iş devretmeyi engeller. `web-fetch`, `claude-code-guide` ve `statusline-setup` kapsam dışıdır. |

Başlık hatırlatıcısı yalnızca sohbet kaydında `set_session_title` geçen Claude uygulamalarında çalışır. 0.1.0 sürümünden geçiyorsanız hatırlatıcıyı açmak için `/audra:setup` komutunu yeniden çalıştırın. 0.2 sürümünden geçerken proje kartları, 0.3 sürümünden geçerken de kota kontrolü için aynısı geçerlidir. 0.5 sürümündeki ayarlarınız çalışmaya devam eder. Çalışma biçimini ve danışmanı seçmek için kurulumu yeniden çalıştırın.

Tek bir araçla çalışabilir veya [Claude](skills/plan/references/claude-cli.md), [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) ve [Command Code](skills/plan/references/commandcode.md) araçlarını birlikte kullanabilirsiniz. Seçtiğiniz bir araç bulunamazsa Audra resmî kurulum komutunu gösterir ve aracı kurmak mı yoksa şimdilik kapalı bırakmak mı istediğinizi sorar. Onayınız olmadan hiçbir şey kurmaz. Oturumu her zaman siz açarsınız.

## Proje kartları

Kartta projenin amacı, klasör yapısı, kod biçimi, kuralları, test komutları ve dokunulmaması gerekenler yer alır. Sonunda da sizin kararlarınız ve öğrendikleriniz bulunur. Kart yenilenince bu son bölüm korunur. 100'den fazla commit biriktiğinde veya `CLAUDE.md`, `AGENTS.md` ya da `GEMINI.md` değiştiğinde kart eskimiş sayılır.

Kartlar yalnızca sizin bilgisayarınızda durur. Audra onları projenize yazmaz. Göreve eklenen kart, görevi hangi model yürütüyorsa ona gider. Harici sağlayıcılar da buna dahildir.

## Veriler ve gizlilik

Ayarlar (`config.json`), çalışan tabloları (`workers-*.md`), dersler (`lessons/*.md`) ve kartlar (`projects/*.md`) hangi uygulamayı kullanırsanız kullanın varsayılan olarak `~/.claude/audra/` altında tutulur. `CLAUDE_CONFIG_DIR` tanımlıysa Audra bu dizinin altındaki `audra/` klasörünü kullanır. `AUDRA_HOME` ile doğrudan başka bir klasör seçebilirsiniz.

Hatırlatıcılar ve kota kontrolü sistemin geçici dizinindeki `audra/` klasörünü kullanır. Bu konumu `AUDRA_STATE` ile değiştirebilirsiniz. Ders hatırlatıcısı zaman damgalarını ve komutlarla hataların özet değerlerini kaydeder. Başlık hatırlatıcısı yalnızca mesaj sayılarını ve oturum ile başlık değiştirme çağrılarının kimliklerine ait özet değerlerini saklar. Mesaj metnini kaydetmez. Kota kontrolü özetlenmiş oturum kimliği başına yalnızca bir zaman damgası tutar; `scripts/quota.mjs` çıktısına hesap bilgisi veya oturum içeriği yazmaz.

Audra kullanım verisi toplamaz. Kontroller bilgisayarınızda çalışır. Harici araçlar kodunuzu, isteklerinizi ve yüklediğiniz dosyaları kendi sağlayıcılarına gönderir. Derslere ve kartlara parola, anahtar veya kişisel bilgi yazmayın.

## Güncelleme ve kaldırma

Claude Code için terminalde yapmak istediğiniz işleme uygun [komutu](https://code.claude.com/docs/en/plugins/install) çalıştırın.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

Codex veya Antigravity'ye daha önceki bir sürümü kurduysanız güncelleyin. 0.5 sürümü bu uygulamalarda düzgün çalışmıyordu. Ayarlarınız, kartlarınız ve dersleriniz korunur.

Codex'te güncellemek için marketplace kaydını yenileyip eklentiyi tekrar ekleyin.

```sh
codex plugin marketplace upgrade audra
codex plugin add audra@audra
```

Antigravity'de güncellemek için klonladığınız klasöre son sürümü çekin, eski sürümü kaldırın ve yeniden kurun.

```sh
git -C ./audra pull
agy plugin uninstall audra
agy plugin install ./audra
```

Antigravity'den kaldırmak için yalnızca `agy plugin uninstall audra` satırını çalıştırın. Codex'te uygulamanın kendi eklenti yöneticisini kullanın.

Güncelleme veya kaldırma sırasında ayarlarınız, dersleriniz ve kartlarınız korunur. Artık ihtiyacınız yoksa veri klasörünü ayrıca silebilirsiniz.

## Sınırlar ve teşekkür

Audra henüz yeni. Şimdiye kadar yalnızca Windows'ta denendi. Bazı karmaşık komutları tanımayabilir. Bu kontroller iş akışına yardımcı olur, güvenlik sağlamaz.

İşi netleştirme ve hata ayıklama konusunda [Superpowers](https://github.com/obra/superpowers), iş devri konusunda [delegate-skills](https://github.com/amElnagdy/delegate-skills) projesinden esinlendik.

[MIT lisansı](LICENSE)
