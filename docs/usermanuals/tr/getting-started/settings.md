# Ayarları değiştirme

Home’da veya sohbette iki mesaj arasında `/settings` yazın. Pencere değerin kaynağını, neyin değişeceğini ve değişikliğin ne zaman uygulanacağını gösterir. Kurulum bilgileri ve bakım için Home’u kullanın.

## Bir terminal tercihini deneyin

1. Home’da `/settings terminal` açın. Belirli bir ayarı bulmak için ayarlar penceresinde `/` tuşuna basıp ayarın adını veya açıklamasını arayın. Örneğin terminalde fareyle metin seçimini ayarlamak için `mouse` yazın.
2. Yön tuşlarıyla bir satır seçin. Düzenleyeceğiniz dosyanın tam yolunu görmek için `f` tuşuna basın. Varsayılan dosya `~/.relavium/config.toml` konumundadır. Başlatırken farklı bir yapılandırma seçtiyseniz değişiklikler o dosyaya yazılır.
3. Önce açıklamayı okuyun. Açma ve kapatma seçeneklerinde Enter değişikliği hemen kaydedebilir. Sayısal ayarlarda Enter geçerli aralığı gösteren bir alan açar. Değeri yazdıktan sonra Enter ile kaydedin veya Esc ile vazgeçin. İnceleme açılırsa Ctrl+Y ile onaylamadan önce okuyun.
4. Sonucu aynı satırda kontrol edin. Kaydedilmiş bir değeri sıfırlamak için `d` tuşuna basın. Değişiklik bir sonraki başlangıçta uygulanacaksa Relavium’dan çıkıp tekrar açın.

**Colours** altında arka planınıza göre **Terminal**, **Pastel dark** veya **Pastel light** seçin. Pastel seçenekleri için gerçek renk desteği gerekir. Önizlemeyi okuyup Ctrl+Y ile onaylayın. Hareketi azaltmak için **Reduce motion** kullanın. Satır içi görünüm beklerken hareketsiz kalır. Ekran modu, fare veya kopyalama ayarı değişince programı yeniden başlatın.

## Yapacağınız işe göre ayarı bulun

- **Modeller ve hesaplar** — Model ve mod seçenekleri için `/settings models`, [katalog güncellemeleri](../providers/models.md) için `/settings catalog` kullanın. Kimlik bilgilerini yönetmek için Home’da `/providers` açın.
- **Araçlar** — `/settings safeguards` bölümünde Auto onayını, yalıtımı ve değerlendiriciyi inceleyin. Geçerli sohbetin [izinlerini](../chat/permissions.md) ayrıca kontrol edin.
- **Harcama** — [Bütçeler](../providers/costs.md) ve alt ajan sayısı için `/settings delegation` açın. Tur, araç, komut süresi ve [web sınırları](../integrations/web.md) için `/settings limits` kullanın.
- **Sohbet** — [Talimatlar ve notlar](../chat/context.md), beceriler, otomatik özetleme ve geri alma için `/settings context` kullanın. İstemlerin önbelleğe alınmasıyla ilgili tercihleri `/settings requests` içinde bulabilirsiniz.
- **Erişim ve geçmiş** — [Web erişimi](../integrations/web.md) için `/settings web` açın. **Permissions** ve **MCP servers** seçeneklerini ayrı ayrı kontrol edin. `/settings requests` altında [otomatik sohbet adlarını](../chat/sessions.md) inceleyin. Home’da `/settings maintenance` ile [sohbetleri](../chat/sessions.md), [iş akışı çalıştırmalarını](../workflows/runs.md) ve [ajan özetlerini](../agents/delegation.md) yönetin.
- **CLI güncellemeleri** — [Güncelleme desteği](installation.md) olan sürümlerde yerel durumu görmek için `/update`, tercihinizi değiştirmek için `/settings updates` açın. Varsayılan Manual modunda arka planda kontrol yapılmaz. Tercih bu cihazda kullanıcınızın tüm projelerinde geçerlidir. Yerel önizlemenin ayrı bir ayarı vardır.
- **Yerel tanılama** — [Sorunu kaydedip tek bir olayı incelemek](../reference/diagnose-mode.md) için `/settings diagnostics` kullanın. Ctrl+P taslağınızı koruyarak ayarları açar. **Diagnostics** listenin sonuna doğru, **This install** seçeneğinin hemen üstündedir.

## Çalışan sayısını sınırlayın ve örnekleri kapatın

`/settings delegation` içindeki **Live workers** yeni sohbetler için çalışan sınırınızı belirler. Aynı anda çalışanların sayısını sınırlamak için pozitif bir sayı seçin. Sıfır kendi üst sınırınızı kaldırır. Proje ve kaynak sınırları geçerli kalır. Devam eden işleri ayrıca [Activity](../agents/delegation.md) ekranından kontrol edin.

İsteğe bağlı [iş akışı araçlarını](../agents/authoring.md) gizlemek için **Compare workflow runs**, **Rehearse workflow examples** ve **Workflow examples** seçeneklerini kapatıp `/create` ekranını yeniden açın. İş akışları, kayıtlı örnekler ve çalıştırma geçmişi korunur. Bekleyen kararları ve başlamış işleri Home’dan kontrol edin.

**Stop on unknown usage** başlangıçta kapalıdır. Açarsanız yeni sohbetlerde kullanım kaydı eksik olduğunda sohbet ve alt ajanlar yeni model çağrısı başlatamaz. Daha önce gönderilen istekler ücretlendirilebilir. `/cost --receipts` çıktısını ve sağlayıcı hesabını kontrol edin. Tahmini tutarın serbest bırakılması kesin ücreti doğrulamaz.

Eski sürüme dönmeden önce yeni iş başlatmayı durdurun. Devam eden işlerin bitmesini bekleyin. Bekleyen ücretleri uyumlu sürümde kontrol edin. Veri yazan tüm süreçleri kapatıp operatör dizininin tamamını izinleriyle yedekleyin. Eski sürümü ayrı bir dizinde, yükseltme öncesine ait doğrulanmış bir yedekle kullanın. Kurtarma için yeni dizini olduğu gibi saklayın.

Eski sürüm için hazırlanan ayar dosyası kopyasını uyumlu sürümde açın. `--config` ile seçilen dosya dahil yolu `f` ile doğrulayın. Desteklenmeyen kayıtlı ayarları kapalı olsalar bile `d` ile kaldırın. Dosyada `workflow_comparison`, `workflow_rehearsal`, `workflow_examples` ve `stop_on_unknown_usage` kalmadığını doğrulayın. Eski sürüm bu harcama denetimini uygulayamaz.

## Doctor yalıtılmış testler için Node kullanamıyorsa

Sohbete devam edebilir ve kullandığınız Node kurulumunu koruyabilirsiniz. Desteklenen bir Mac’te Auto ile yalıtılmış Node testleri çalıştırmak için `/doctor` ekranında **Confinement** satırını açın. **Find Node** göründüğünde **Enter** tuşuna basın. Aynı ekrana `/settings safeguards` içinden **Confinement** → **Node for confined tests** yoluyla da ulaşabilirsiniz. Kontrol tamamlanamadıysa **Checks** listesine dönüp `r` tuşuyla yeniden deneyin.

Relavium, macOS 15 ve üzeri sürümlerde bu özelliği denetler ve Apple Silicon ya da Intel paketini otomatik seçer. Doğrulanmış kopyayı çevrimdışı da kullanabilirsiniz. Linux ve Windows’ta bu yalıtım seçeneği henüz kullanılamıyor. Node kurulumunuzu değiştirmeniz gerekmez.

1. Doğrulanan yerel kopyayı seçin. Başka bir kurulumunuz varsa **Choose an existing file** seçeneğini kullanın. Bu kontrol çevrimdışı çalışır. Tarama yarım kalırsa **Continue checking this Mac** ile devam edin.
2. **Review download** sunuluyorsa özel bir kopya indirebilirsiniz. Kaynağı, gereken alanı ve konumu inceleyin. Önce **Enter**, ardından **Ctrl+Y** tuşlarına basın. Yalnızca bu adım nodejs.org’a bağlanır. Homebrew ve terminal ayarlarınız korunur.
3. Projeyi, Node kopyasını ve komutu kontrol edin. Bu projede kullanmak için önce **Enter**, ardından **Ctrl+Y** ile onaylayın. **Esc** ile dönerseniz indirdiğiniz kopya saklanır. Başka bir proje için ayrıca onay vererek aynı kopyayı kullanabilirsiniz.
4. Sonuç ekranında kalan adımları kontrol edin. **Current project confinement** proje erişimini yönetir. **Confinement for Node tests** yeni sohbetlerde geçerli olur. Kurulum sırasında proje testi çalışmaz. Node hazır olsa bile her çalıştırmada proje dosyaları ayrıca kontrol edilir.

Önceki seçime dönmek için **Use Relavium’s Node for confined tests** satırını kullanın. Özel kopyayı kullanan tüm projelerde seçimi değiştirdikten ve testler durduktan sonra **Remove downloaded copy** ile kopyayı kaldırabilirsiniz.

## Hangi değerin uygulandığını kontrol edin

Proje veya çalışma alanı kendi sınırlarını belirleyebilir. Kişisel bir sınırı kapattığınızda daha düşük bir proje sınırı geçerli kalabilir. Tur sınırını değiştirdikten sonra sohbeti yeniden açıp kaydedilen değer ile uygulanan değeri karşılaştırın. Bir seçenek kullanılamıyorsa nedenini görmek için onu seçin.

Home’da `/settings install` ile çalışan CLI sürümünü, Node ortamını ve yerel dosyaları kontrol edin. Enter kurulum kontrollerini açar. Siz düzenlerken yapılandırma değiştiyse ayarları yeniden açın ve tekrar denemeden önce güncel değerleri inceleyin.

## Tercihleri sıfırlamadan önce

Desteklenen sistemlerde Home’dan `/settings maintenance` açıp **Restore editable preferences** seçin. Önerilen değişikliklerin tamamını okuyun. Hepsini uygulamak istiyorsanız Enter’a basıp Ctrl+Y ile onaylayın. Sonuçta görünen kurtarma dosyasının yolunu not alın. Windows’ta toplu sıfırlama kullanılamaz. Ayarları tek tek değiştirebilirsiniz.

Sıfırlama kimlik bilgilerini, izinleri, başlangıç modeli ve modu tercihlerini ve depo dosyalarını korur. Çalıştırma ve sohbet kayıtları için [geçmiş bakımına](../reference/privacy.md), tek tek seçenekler için [ayarlar başvurusuna](../../../reference/cli/settings.md) bakın.
