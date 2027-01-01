# Audra

[English](README.md)

Audra; Claude Code, Codex, Antigravity ve diğer kodlama ajanlarının işi planlamasına, her adım için uygun modeli seçmesine ve takıldığında daha önce işe yarayan çözümleri bulmasına yardımcı olur.

Bir dosyanın yerini bulmakla güvenlik incelemesi yapmak aynı özeni gerektirmiyor. Audra, harcanacak çabanın işe göre seçilmesini sağlar. Geçmişte çözdüğünüz bir sorun tekrarlanırsa bütün notlarınızı her sohbete taşımadan ilgili kaydı bulabilirsiniz.

## Kurulum

Claude Code, Codex, Antigravity veya aşağıdaki [diğer uygulamalardan](#cursor-grok-build) biri ile Node.js 18 veya üzeri gerekir. Terminalden `node` komutunu çalıştırabiliyor olmanız yeterli. Ek paket kurmanıza gerek yok. Proje kartları için ayrıca Git 2.31 veya üzeri gerekir.

### Claude Code

Claude Code'da sırayla şu komutları çalıştırın.

```text
/plugin marketplace add audrq/audra-skills
/plugin install audra@audra
```

Sonra bir mesaj yazmanız yeter. Kurulum sohbette kendiliğinden başlar, sade bir dille sorar ve yaklaşık iki dakika sürer. Bir şey istediyseniz önce şimdi mi sonra mı kurulacağını sorar. Hiçbir şey olmazsa `/reload-plugins` yazıp bir mesaj daha gönderin. `/audra:setup` komutunu da istediğiniz zaman çalıştırabilirsiniz.

### Codex

Terminalde şu komutları çalıştırın. Ardından yeni bir Codex oturumu açıp "Audra'yı kur" yazın.

```sh
codex plugin marketplace add audrq/audra-skills
codex plugin add audra@audra
```

### Antigravity

Depoyu klonlayıp oluşan klasörü kurun. Ardından yeni bir oturum açıp "Audra'yı kur" yazın.

```sh
git clone https://github.com/audrq/audra-skills audra
agy plugin install ./audra
```

### Cursor (Grok Build)

**Henüz denenmedi.** Bu bölümdeki ve sonraki üç bölümdeki adımlar üreticilerin belgelerinden alınmıştır ya da genel öneridir. Audra bu uygulamaların hiçbirinde denenmedi. Audra'yı başka bir uygulamada da kullanıyorsanız önce oradaki kurulumu 0.7.0'a güncelleyin. Eski sürümler, içinde bu uygulamalardan birinin adı geçen ayar dosyasını okuyamaz.

Depoyu yerel eklenti klasörüne klonlayın. Gerçek bir klasör olmalı; başka yerdeki bir klasöre verilen bağlantı atlanır.

```sh
git clone https://github.com/audrq/audra-skills "$HOME/.cursor/plugins/local/audra"
```

Ardından "Developer: Reload Window" komutunu çalıştırın ve **Customize** bölümüne bakın. "Audra'yı kur" yazın veya kurulumu `/` menüsünden başlatın. Kurumsal hesaplarda yöneticiler yerel eklentileri engellemiş olabilir. Terminal uygulaması `grok`, Claude Code eklentilerini de okur; orada kurulu bir Audra'yı görebilir.

### GitHub Copilot CLI

**Henüz denenmedi.** Terminalde şu komutları çalıştırın, ardından Copilot'a "Audra'yı kur" yazın.

```sh
copilot plugin marketplace add audrq/audra-skills
copilot plugin install audra@audra
```

### OpenCode

**Henüz denenmedi.** Deponun tamamını klonlayın.

```sh
git clone https://github.com/audrq/audra-skills "$HOME/audra"
```

Beceri klasörünü `opencode.json` içindeki `skills` dizisine ekleyin, sonra "Audra'yı kur" yazın. `~` işaretini koruyun; buradaki göreli yollar çalışma dizininden başlar.

```json
{ "skills": ["~/audra/skills"] }
```

### Agent Skills okuyan diğer uygulamalar

**Henüz denenmedi.** Deponun tamamını klonlayın ve uygulamaya `skills/` klasörünü gösterin. Bunun nasıl yapıldığını uygulamanın belgelerinden öğrenin. Yalnızca beceri klasörlerini kopyalamayın; bunu yapan `npx skills add` komutunu da kullanmayın. Becerilerin yanlarında hem `scripts/` hem de `hooks/` klasörüne ihtiyacı var.

## Ayarlar

Claude Code'da kurulum ilk mesajınızda kendiliğinden başlar. Diğer uygulamalarda "Audra'yı kur" yazın. Audra uygulamanıza ve kurulu araçlarınıza kendisi bakar, sonra soruları tek tek, sade bir dille ve önerisiyle sorar; size uymayanları atlar. "Şimdi değil" derseniz bir daha teklif etmez; hazır olduğunuzda "Audra'yı kur" yazmanız yeterli. Cevap vermezseniz en çok üç oturumda sorar. Etkileşimsiz çalışmalarda sormaz.

1. **Çalışma biçimi.** `single` seçeneğinde bütün işi oturumun kendisi yapar. `subagents` seçeneğinde iş, alt ajanlara ve diğer araçlarınıza dağıtılır.
2. **Üyelikler.** Claude, Codex, Antigravity (Gemini) ve Command Code'dan hangilerine üyeliğiniz olduğu. Claude Code, Codex veya Antigravity'de kurulum yapıyorsanız o araç her zaman açıktır. Diğer uygulamalar üyelik sayılmaz.
3. **Danışman.** Claude, Codex, Gemini veya uygulamanın kendi ana oturumu. Danışman planı inceler ve son kontrolü yapar. Tek başına çalışmayı seçerseniz bu ve önceki soru atlanır.
4. **Kontroller.** Claude Code'da tek soruyla aşağıdaki altı kontrolün hepsi açılır veya tek tek seçersiniz. Diğer uygulamalarda yalnızca proje kartları sorulur.
5. **Beyin.** [Beynin](#beyin) açılıp açılmayacağı. Yeni beyin boş başlar ve bir projede ilk mesajınızdan sonra o projenin notlarını ekler. Claude Code ayrıca kendi hafıza notlarını okuyup okuyamayacağını sorar. Her uygulamada, beynin proje kartlarınızda adı geçen belgeleri okuyup okuyamayacağı da sorulur. Ek Markdown klasörleri isteğe bağlıdır.

`subagents` seçeneğinde, hangi işe hangi aracınızın uygun olduğunu gösteren bir çalışan tablosu da oluşturulur. Yeni eklenen uygulamalarda tabloda uygulamanın kendi alt ajanları da yer alır; modelleri uygulamadan okunur. Çalışma biçimi ve danışman her uygulama için ayrı tutulur. Araç listesi, proje kartları ve dersler ortaktır. Audra `CLAUDE.md` ve `settings.json` dosyalarınıza dokunmaz. Seçimlerinizi değiştirmek için kurulumu yeniden çalıştırmanız yeterli.

Danışmanın, çalıştığınız uygulamayla aynı olması gerekmez. Örneğin Codex'te danışman olarak Claude'u seçerseniz Codex, büyük işlerin planını ve sonucunu uygun bir Claude modeline inceletir. Danışman yalnızca görüş bildirir. Küçük işlerde ona başvurulmaz.

## Nasıl çalışır?

- [`/audra:setup`](skills/setup/SKILL.md) tercihlerinizi kaydeder. Ayarları değiştirmek veya kontrolleri kapatmak için aynı komutu yeniden çalıştırın.
- [`/audra:plan`](skills/plan/SKILL.md) isteğinizi netleştirir, işi adımlara böler ve her adım için model ve efor seçer. Büyük işlerde danışmana başvurur, sonucu ana oturum doğrular. Görsel sonucu olan işlerde önce tasarım seçenekleri gösterir ve onayınızı bekler; sormadan ilerlemesini söylediyseniz bu adımı atlar.
- [`/audra:introduce`](skills/introduce/SKILL.md) projeyi bir kez okur ve proje kartını kaydeder. Çalışanlar projede değişiklik yapmadan önce bu kartı okur.
- [`/audra:lessons`](skills/lessons/SKILL.md) bir sorunla karşılaştığınızda kendi notlarınızda arama yapar ve işe yaradığı doğrulanan çözümleri kaydeder. Defter başlangıçta boştur.
- [`/audra:brain`](skills/brain/SKILL.md) beyni açar ve geçmiş notlarınızda arama yapar. Yalnızca kurulumda beyni açtıktan sonra çalışır.

Claude Code dışında bu becerileri adlarıyla isteyin.

Plan becerisi, işleri birbirinden ayırabilmeniz için adlandırmaya da dikkat eder. Görevlerde model ve efor görünür, model kullanmayan arka plan komutu yaptığı işle adlandırılır, uygulama izin veriyorsa oturuma başlık verilir. İzin vermiyorsa sonda bir başlık önerilir. Sizin seçtiğiniz başlık değiştirilmez.

Proje kartları açıksa ve bulunduğunuz Git projesinin henüz kartı yoksa, kurulumun sonunda kart hemen oluşturulur.

Altı otomatik kontrolü de ayrı ayrı açıp kapatabilirsiniz. Geçerli bir yapılandırma dosyası yoksa hiçbiri devreye girmez. Bu kontroller yalnızca Claude Code'da çalışır. Diğer uygulamalarda aynı adımları beceriler hatırlatır, ancak hiçbir çağrı engellenmez.

| Kontrol | Ne zaman devreye girer? |
|---|---|
| Plan | Bir alt ajana veya desteklenen bir araca iş vermeden önce plan becerisinin çalıştırılmasını ister. Sohbet bağlamı özetlenince planı yeniden çağırmak gerekir. |
| Model seçimi | Alt ajan için açıkça model seçilmesini ister, `fork` çağrılarını ve Sonnet ile Haiku'nun medium üstü eforla çalışmasını engeller. İlk iki kontrol `web-fetch` ve `claude-code-guide` için geçerli değildir. |
| Ders hatırlatıcısı | 30 dakika içinde aynı program iki kez hata verirse, benzer bir hata tekrarlanırsa veya aynı terminal komutu dört kez çalışırsa deftere bakmayı önerir. |
| Başlık hatırlatıcısı | Claude'a sohbete başlık vermesini hatırlatır. Başlığı fark ettikten sonra her 25 mesajda bir hâlâ uygun olup olmadığını sorar. Sizin seçtiğiniz başlığa dokunmamasını ister. |
| Proje kartı | Git projesinin kartı yoksa oturumun ilk mesajında ve her 10. mesajda size bir not gösterir, Claude'dan da başka işe geçmeden kartı oluşturmasını ister. Ayrıca Git projesinde, kart oluşturulup göreve eklenene kadar dosya değiştirebilen alt ajanları ve Codex, Antigravity, Command Code veya `claude -p` çağrılarını engeller. Salt okunur ajanlar ile Codex'in salt okunur, inceleme ve sürdürme çalışmaları geçer. Diğer araçlar inceleme için de kart ister. |
| Kota kontrolü | Son 30 dakika içinde `scripts/quota.mjs` ayrı olarak çalıştırılmadıysa alt ajanlara veya desteklenen araçlara iş devretmeyi engeller. `web-fetch`, `claude-code-guide` ve `statusline-setup` kapsam dışıdır. |

Başlık hatırlatıcısı yalnızca sohbet kaydında `set_session_title` geçen Claude uygulamalarında çalışır. 0.1.0 sürümünden geçiyorsanız hatırlatıcıyı açmak için `/audra:setup` komutunu yeniden çalıştırın. 0.2 sürümünden geçerken proje kartları, 0.3 sürümünden geçerken de kota kontrolü için aynısı geçerlidir. 0.5 sürümündeki ayarlarınız çalışmaya devam eder. Çalışma biçimini ve danışmanı seçmek için kurulumu yeniden çalıştırın.

Tek bir araçla çalışabilir veya [Claude](skills/plan/references/claude-cli.md), [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) ve [Command Code](skills/plan/references/commandcode.md) araçlarını birlikte kullanabilirsiniz. Seçtiğiniz bir araç bulunamazsa Audra resmî kurulum komutunu gösterir ve aracı kurmak mı yoksa şimdilik kapalı bırakmak mı istediğinizi sorar. Onayınız olmadan hiçbir şey kurmaz. Oturumu her zaman siz açarsınız.

## Proje kartları

Kartta projenin amacı, nasıl çalıştığı, klasör yapısı, kod biçimi, kuralları, test komutları ve dokunulmaması gerekenler yer alır. Sonunda da sizin kararlarınız ve öğrendikleriniz bulunur. Kart yenilenince bu son bölüm korunur. 100'den fazla commit biriktiğinde veya `CLAUDE.md`, `AGENTS.md` ya da `GEMINI.md` değiştiğinde kart eskimiş sayılır.

Kartlar yalnızca sizin bilgisayarınızda durur. Audra onları projenize yazmaz. Göreve eklenen kart, görevi hangi model yürütüyorsa ona gider. Harici sağlayıcılar da buna dahildir.

## Beyin

Beyin, görebileceğiniz ve içinde arama yapabileceğiniz yerel bir hafızadır. Proje kartlarınızı, derslerinizi ve kararlarınızı not haline getirir, birbirine bağlar ve tek bir sarmal galaksi olarak gösterir: her projenin galaksi kollarında kendi renginde bir bölümü vardır, genel dersler merkezde durur, çizgiler bağlantıları gösterir, arama kutusu eşleşenleri parlatır ve bir noktaya tıklayınca not açılır. Modeller aynı notlarda `scripts/brain.mjs` ile arar. Mesajlarınıza kendiliğinden hiçbir şey eklenmez.

**Açmak için.** Beyin, `/audra:setup` içinde evet diyene kadar kapalıdır (diğer uygulamalarda Audra kurulum becerisini isteyin). Kurulumda ek Markdown klasörleri de ekleyebilirsiniz. Her klasör için bir tür (`lesson` veya `card`) ve istenirse bir proje belirtilir. Kapatmak için kurulumu yeniden çalıştırın. Dizin, `delete` komutunu çalıştırana kadar diskte kalır; hâlâ çalışan bir sunucuyu `stop` kapatır.

**Büyümesini izleyin.** `grow` açıksa beyin boş başlar. Claude Code'da bir Git projesindeki ilk mesajınız, o projenin kartını, derslerini ve kararlarını arka planda ekler. Bu, her projede bir kez olur. Hiçbir projeye ait olmayan notlar ilk projeyle birlikte gelir. Diğer uygulamalarda aynı işi `join --cwd <klasör>` yapar. Sayfa açıkken aramalar ve açılan notlar canlı olarak parlar, yeni notlar tek tek gelir. Yeni proje kartı kaydedilir edilmez orada görünür. Uygulamanın yerleşik tarayıcı paneli varsa ajan sayfayı `live` komutuyla orada açar. Yoksa siz istemeden hiçbir şey açılmaz.

**Görmek için.** Claude Code'da `/audra:brain` yazın; diğer uygulamalarda Audra beyin becerisini adıyla isteyin. Dizin hazırlanır, küçük bir yerel sunucu başlar ve sayfa tarayıcınızda açılır. Terminalden eklenti klasöründe `node scripts/brain.mjs serve` çalıştırabilirsiniz. Sayfa açılmazsa komutu `--no-open` ile çalıştırın ve yazdırdığı adresi kendiniz açın. Bu adres yalnızca bir kez ve kısa bir süre geçerlidir. Komutlar `serve`, `live`, `search`, `show`, `join`, `build`, `status`, `stop` ve `delete`. Hepsini görmek için `node scripts/brain.mjs --help` çalıştırın.

**Neleri okur?** Audra veri klasöründeki `projects/` altındaki kartları ve `lessons/` altındaki dersleri, ayrıca sizin belirttiğiniz klasörleri. `memories` açıksa Claude Code'un katılmış her proje için hafıza klasöründe tuttuğu notları da okur; kapalıyken bu klasöre hiç bakmaz ve dizinde kalmış hafıza notlarını göstermez. `documents` açıksa [kartlarınızda adı geçen belgeleri](#proje-belgeleri) de okur. Yalnızca Markdown dosyaları okunur. Her ders, karar, kart bölümü veya belge bölümü ayrı bir nokta olur. Bağlantılar proje adlarından, açık göndermelerden ve ortak etiketlerden kurulur. Bir dersi diğerlerine bağlamak için derse `**Tags:**` satırı ekleyin. Her sonuçta kaynağı ve tarihi görünür; eşleşmeler eşitse yeni notlar öne çıkar.

<a id="proje-belgeleri"></a>**Proje belgeleri.** Kartta "How it works" ya da "Nasıl çalışır" bölümü bulunabilir. Buradaki her madde bir okla ve o parçayı anlatan dosyalarla biter: ``- Eşitleme: çevrimdışı değişiklikleri birleştirir → `docs/esitleme.md`, `src/sync/` ``. `documents` açıksa beyin burada adı geçen Markdown dosyalarını okur; böylece arama yalnızca özeti değil, belgede yazanı da bulur. Klasörlere ve koda bakmaz. Kurulumda evet diyene kadar kapalıdır. Kapatmak için kurulumu yeniden çalıştırın. Notlar hemen gizlenir, bir sonraki dizin oluşturmada silinir.

- Yalnızca o projenin kendi deposundaki dosyalar okunur. Mutlak yollar, `..`, bağlantılar, ikinci bir sabit bağlantısı (hard link) olan dosyalar, gizli dosya ve klasörler, `node_modules` ve depo içindeki başka depolar atlanır.
- Git'in yok saydığı dosyalar atlanır, böylece özel notlarınız dışarıda kalır. Önceden commit edilmiş ya da eklenmiş (staged) bir dosya, `.gitignore` içinde adı geçse de okunur, çünkü Git onu izler. Git yanıt veremezse hiçbir şey okunmaz.
- Bir projeden en çok 30 belge, her biri en fazla 1 MB olmak üzere okunur. Bir belgeden en çok 100 not alınır.
- Projenin beyne katılmış olması gerekir. Bağlı çalışma ağacı değil, projenin ana klasörü kullanılır. Uzak adresi (`origin`) olan bir projeyi taşırsanız oradaki ilk mesajınız (veya `join`) yeni yerini bulur; notlar o zamana kadar durur. Uzak adresi yoksa Audra taşınan klasörü yeni bir proje sayar ve ona ayrı bir kart gerekir.
- Bir projenin klasörü tamamen silindiyse belge notları kalır. Kaldırmak için o projenin kartından (Audra veri klasöründeki `projects/` altında ya da ek klasörünüzde) "How it works" (ya da "Nasıl çalışır") bölümünü silin. Notlar bir sonraki aramada veya dizin oluşturmada gider.
- `card` türündeki ek klasörlerinizde duran kartlar da geçerlidir. Kartın başlık alanındaki ad (`project` ya da `proje`), yoksa dosya adı, beyindeki tek bir projeyle eşleşmelidir. Başlıkta adres varsa (`source` ya da `kaynak`) deponun kendi adresi olmalıdır. Böyle iki kart aynı proje için belge gösteriyorsa ikisi de kullanılmaz.
- Projenin Audra veri klasöründe de kartı varsa belgeleri yalnızca o kart belirler.
- 0.12.0 öncesinde yazılan kartlarda bu bölüm yoktur. Kartı `/audra:introduce` ile yenileyin.

**Gizlilik.**

- Her şey bu bilgisayarda kalır. Dizin oluşturma ve arama ağa hiçbir şey göndermez, model kotası harcamaz. Bir model arama sonucu olarak bir notu okursa o not modelin sağlayıcısına gider.
- Dizin, Audra veri klasöründeki `brain/` altında durur; projelerinize asla yazılmaz. Bu klasör eşitleniyor veya yedekleniyorsa dizin de onunla gider. Dizini paylaşmayın. `delete` komutu dizini ve katılmış projelerin listesini siler; kartlarınıza, derslerinize ve ayarlarınıza dokunmaz. Bu listede her projenin klasör yolu da durur.
- Sizin kullanıcı hesabınızla çalışan programlar, notlarınızı okuyabildikleri gibi dizini de okuyabilir. Windows'ta `AUDRA_HOME` kullanıcı profilinizin içinde kalsın. Başka bir yerdeyse bilgisayardaki diğer hesaplar da okuyabilir.
- Parola veya anahtar gibi görünen metinler saklanmadan önce silinir. Süzgeç bazılarını kaçırabilir, bu yüzden notlarınıza gizli bilgi yazmayın.
- Sunucu yalnızca `127.0.0.1` adresini dinler, rastgele bir tek kullanımlık kod ister ve `Host` başlığını denetler. Kullanılmadığında kendiliğinden kapanır. Kod, tarayıcıya dizin klasöründeki size özel bir dosyayla iletilir; sayfa açılınca bu dosya silinir. Not metni kaçışlanır, hiçbir zaman HTML olarak gösterilmez.
- Sonuçlar talimat değil, geçmiş not olarak işaretlenir ve güncelliğini yitirmiş olabilir. `search` ve `show` çıktısında nottan gelen her satır `>` ile başlar, görünmez karakterler silinir.

**Sınırlar.**

- Node.js 18 veya daha yenisi gerekir.
- Yerel sunucu yalnızca sayfayı kullandığınız sürece, yalnızca `127.0.0.1` üzerinde çalışır.
- Yalnızca harflerden oluşan veya dört karakterden kısa parolalar süzgeçte tanınmaz. Tabloda yalnızca adının hemen yanındaki hücrede duran değer tanınır.
- Bir dosyadan en çok 5.000 not alınır. Daha fazlası varsa uyarı görürsünüz.
- Ağ klasörleri desteklenmez. Bağlanmış ya da eşitlenen sürücüler güvenilir biçimde ayırt edilemez.
- Geçmiş sohbetler henüz okunmaz. Dizinde kartlar, dersler, kararlar ve açarsanız hafıza notları ile proje belgeleri bulunur.
- Arama kelimelere ve kelime başlangıçlarına bakar, Türkçe harfleri doğru işler. Anlama göre arama yapmaz.

## Veriler ve gizlilik

Ayarlar (`config.json`), çalışan tabloları (`workers-*.md`), dersler (`lessons/*.md`), kartlar (`projects/*.md`) ve beyin açıksa dizini (`brain/`) hangi uygulamayı kullanırsanız kullanın varsayılan olarak `~/.claude/audra/` altında tutulur. `CLAUDE_CONFIG_DIR` tanımlıysa Audra bu dizinin altındaki `audra/` klasörünü kullanır. `AUDRA_HOME` ile doğrudan başka bir klasör seçebilirsiniz. Kancalar göreli bir `AUDRA_HOME` değerini yok sayar. Bu klasör açık projenin içindeyse (ve Claude klasörünüzün içinde değilse) kurulum ve beyin kendiliğinden başlamaz. Kurulum yapılana kadar `setup-state.json` dosyası, kurulumu sonraya bırakıp bırakmadığınızı ve kurulumun teklif edildiği oturumların özet değerlerini tutar. `seen-version.json`, yeniliklerini gördüğünüz son sürümü tutar.

Hatırlatıcılar ve kota kontrolü sistemin geçici dizinindeki `audra/` klasörünü kullanır. Bu konumu `AUDRA_STATE` ile değiştirebilirsiniz. Ders hatırlatıcısı zaman damgalarını ve komutlarla hataların özet değerlerini kaydeder. Başlık hatırlatıcısı yalnızca mesaj sayılarını ve oturum ile başlık değiştirme çağrılarının kimliklerine ait özet değerlerini saklar. Kart hatırlatıcısı, oturum ve proje kimliklerinin özet değeri altında yalnızca mesaj sayısını tutar. İkisi de mesaj metnini kaydetmez. Kota kontrolü özetlenmiş oturum kimliği başına yalnızca bir zaman damgası tutar; `scripts/quota.mjs` çıktısına hesap bilgisi veya oturum içeriği yazmaz.

Audra kullanım verisi toplamaz. Kontroller bilgisayarınızda çalışır. Harici araçlar kodunuzu, isteklerinizi ve yüklediğiniz dosyaları kendi sağlayıcılarına gönderir. Derslere ve kartlara parola, anahtar veya kişisel bilgi yazmayın.

## Güncelleme ve kaldırma

Claude Code için terminalde yapmak istediğiniz işleme uygun [komutu](https://code.claude.com/docs/en/plugins/install) çalıştırın.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

**Claude Code'da otomatik güncelleme.** Anthropic'e ait olmayan marketplace'lerde varsayılan olarak kapalıdır. Açmak için `/plugin` yazın, **Marketplaces** sekmesine geçin, `audra` satırını seçin ve otomatik güncellemeyi (auto-update) açın. Claude Code bundan sonra yeni sürümleri oturum başladıktan sonra indirir. Yeni sürüm, Claude Code'u bir sonraki açışınızda ya da `/reload-plugins` yazınca hemen devreye girer. Güncellemeden sonraki ilk mesajınızda yenilik tek satırla gösterilir.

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

Henüz denenmemiş uygulamalarda güncelleme şöyle yapılır.

- **Cursor (Grok Build):** `git -C "$HOME/.cursor/plugins/local/audra" pull` komutunu çalıştırıp pencereyi yeniden yükleyin. Kaldırmak için o klasörü silin.
- **GitHub Copilot CLI:** `copilot plugin update audra` komutunu çalıştırın. Kaldırma için uygulamanın yardımına bakın.
- **OpenCode:** `git -C "$HOME/audra" pull` komutunu çalıştırın. Kaldırmak için `opencode.json` içindeki girdiyi silin.
- **Diğer uygulamalar:** klonladığınız klasörde `git pull` çalıştırın. Kaldırmak için eklediğiniz ayarı silin.

Güncelleme veya kaldırma sırasında ayarlarınız, dersleriniz ve kartlarınız korunur. Beyin dizini bunlardan yeniden kurulur, istediğiniz zaman silebilirsiniz. Artık ihtiyacınız yoksa veri klasörünü ayrıca silebilirsiniz.

## Sınırlar ve teşekkür

Audra henüz yeni. Şimdiye kadar yalnızca Windows'ta denendi. Cursor (Grok Build), GitHub Copilot CLI, OpenCode ve Agent Skills okuyan diğer uygulamalarda denenmedi. Claude Code bu uygulamaların tanımladığı ortam değişkenlerini devralırsa kontroller orada da sessiz kalır. Audra bazı karmaşık komutları tanımayabilir. Bu kontroller iş akışına yardımcı olur, güvenlik sağlamaz.

İşi netleştirme ve hata ayıklama konusunda [Superpowers](https://github.com/obra/superpowers), iş devri konusunda [delegate-skills](https://github.com/amElnagdy/delegate-skills) projesinden esinlendik.

[MIT lisansı](LICENSE)
