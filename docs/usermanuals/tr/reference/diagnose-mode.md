# Sorunu tanılama ve destek raporu hazırlama

Tekrarlayabildiğiniz bir sorunu kaydetmek için geliştirme sürümündeki **Diagnostics** bölümünü kullanın. Kayıt başlangıçta kapalıdır. Daha önce yaşanan hataları geriye dönük kaydedemezsiniz. Relavium teknik ekibe hiçbir şey göndermez. Yayımlanan CLI sürümünde bu seçenekler bulunmayabilir.

## Başlamadan önce

Önce [sorun giderme](troubleshooting.md) adımlarına bakın. Kurulumu denetlemek için `/doctor` komutunu, hangi işlerin tamamlandığını görmek için [çalıştırma geçmişini](../workflows/runs.md) kullanın. Sağlayıcı testi ücretli bir istek gönderebilir. Diagnostics kendi başına sağlayıcıya istek göndermez.

Bu sürümde kayıt, Apple silicon işlemcili Mac’lerde uyumlu yerel bileşen ve doğrulanmış özel bir klasörle kullanılabilir. Diğer platformlarda veya güvenliğini doğrulayamadığınız klasörlerde kayıt açılamaz. Kayıtlar CLI’yi ne zaman kullandığınızı gösterebilir. Dosyalar cihazınızda düz metin olarak tutulur. Projelerin, paylaşılan alanların, yedekleme ve eşitleme hizmetlerinin dışında bir klasör seçin.

## Kısa bir kayıt başlatın

1. Home’da veya sohbet turları arasında taslağı koruyarak [ayarları](../getting-started/settings.md) açmak için Ctrl+P’ye basın. **Diagnostics** bölümünü seçin. Ayarlarda `/` tuşuna basıp `logs` sözcüğünü de arayabilirsiniz. Giriş satırı boşsa `/settings diagnostics` yazın.
2. **Log folder** altında **Show full location** ile tam yolu görün. Varsayılan klasör `~/.relavium/diagnostics/`. Değiştirmek için **Choose local parent** seçeneğine girip mevcut özel bir klasörün mutlak yolunu yazın. Yeni günlükler buradaki `.relavium-diagnostics/` alt klasörüne kaydedilir. Doğrulama başarısız olursa yolu düzeltin veya Esc ile dönüp **Use default folder** seçeneğini kullanın.
3. **Write every** varsayılan olarak 10 saniyedir. Gerekirse 1 ile 300 saniye arasında bir süre seçin. **Stop after** varsayılan olarak 30 dakikadır. 15 veya 60 dakikayı ya da siz durdurana kadar kayıt için **Until stopped** seçeneğini kullanabilirsiniz. Her değişikliği inceleyin. Page Down ile tüm sayfaları okuyun, Enter’a basın ve onay hazır olduğunda Ctrl+Y kullanın. Kayıt kapalıyken tercih değiştirmek kaydı başlatmaz.
4. **Diagnose mode** satırını seçin. Klasörün tam yolunu, bitiş zamanını ve kapsamı kontrol edin. Bu CLI ve aynı kullanıcı diziniyle başlatılan yeni komutlar kayıt tutabilir. Betikler ve diğer projeler de kapsama girer. Hâlihazırda çalışan diğer komutlar kayda katılmaz. Yalnızca bu kapsam uygunsa onaylayın.
5. **Stop and save** satırını ve kayıt durumunu kontrol edin. Esc ile önceki ekrana dönün. Ayarları kapatıp taslağınıza devam edebilirsiniz. Yeniden başlatmak bitiş zamanını değiştirmez. Daha kısa bir süre seçerseniz süre ilk başlangıçtan itibaren hesaplanır ve kayıt hemen durabilir. **Until stopped** seçtiyseniz yeniden başlattığınızda kayıt devam eder.

## Güvenli bir örnek deneyin

Aynı geliştirme sürümü ve kullanıcı diziniyle ikinci bir terminal açın. Yeni ve boş bir klasörde örnek dosyanın bulunmadığını kontrol edin. Aşağıdaki komutu bir kez çalıştırın.

```bash
relavium --json run FAILED_SAMPLE.yaml
```

Beklenen çıkış kodu 2’dir. Dosya bulunmadığı için iş akışı başlamaz. İlk terminalde **Diagnostics** bölümüne dönün. İkinci komut kendi olayını çıkarken kaydetti. İlk terminalde bekleyen olay sayısı hâlâ sıfır olabilir.

Bekleyen olay sayısı, bu CLI’de diske yazılmayı bekleyen olayları gösterir. Hemen kaydetmek için **Save now** seçin. **Retry write** yalnızca yerel kayıt işlemini tekrarlar. Gerçek bir isteği yinelemeden önce iletilip iletilmediğini, ücret alınıp alınmadığını ve dosyaların değişip değişmediğini kontrol edin. Sonuç belirsizse işlem gerçekleşmiş olabilir.

**Stop and save** seçeneğini kullanın. Yerel olarak kaydedilen, kaybolan ve kaydedildiği doğrulanamayan olay sayılarını inceleyin. Kullanıcı dizininin tamamı için kaydın durduğunu ayrıca kontrol edin. Diğer komutlar bekleyen olaylarını kaybedebilir. Durdurma doğrulanamazsa Enter veya Esc ile Diagnostics ekranına dönün. Durum yenilenir. **Stop and save** hâlâ görünüyorsa yeniden deneyin.

## Kayıt kapalıyken bir olayı inceleyin

1. **Review logs** bölümünü açın. Zamana göre kaydı seçin. Önceki bir konuma bakmak için **Other folders** seçeneğini kullanın. Son hatayı veya bir olayı seçin. Örnekte **Start command** satırını arayın.
2. CLI ve Node sürümlerini ve işletim sistemini rapora eklememek için **Include environment** satırını **No** konumunda bırakın. Tek olay için **Preview this incident** seçin. Aynı işleme bağlı olayları görmek için varsa **Include related attempts** seçin. **Include nearby events** aynı kayıtta 30 saniye öncesi ile 30 saniye sonrası arasından en fazla 12 olayı gösterir. Bazıları sorunla ilgisiz olabilir.
3. Olay sayısını, eksikleri, dışarıda kalanları, dosyanın tam yolunu ve bayt sayısını kontrol edin. **Time unknown** geçen sürenin belirlenemediğini gösterir. **Delivery unknown** yazıyorsa istek hedefine ulaşmış olabilir. Raporun tamamını okuyun. İptal etmek için Esc kullanın. Ayrı bir özel kopya kaydetmek için Enter’a basıp onay hazır olduğunda Ctrl+Y’ye basın. Sonuç ekranında kayıt yolunu doğrulayın.

Tek olay içeren örnek bir rapor aşağıdaki gibi görünür.

```text
Relavium support report
Environment omitted
1 event · 0 other valid events omitted
No known gaps in the saved rows.

+0 s · error · CLI · Start command
invocation_refused
The command could not start.
Delivery unknown

Check existing work before repeating an operation.
```

> Günlük dosyalarını teknik ekiple paylaşmadan önce kişisel bilgi ya da parola, API anahtarı, özel anahtar veya erişim belirteci gibi gizli bilgiler içerip içermediklerini kontrol edin.

Kaydettiğiniz `support-….txt` dosyasını cihazınızda açıp tekrar okuyun. Paylaşmanız uygunsa yalnızca incelediğiniz kopyayı kendiniz gönderin. Kimlik bilgilerini, klasörün tamamını, geçmiş veritabanını veya çökme dökümünü göndermeyin. CLI sabit teknik kodları, sırayı, zamanı ve varsa yeniden deneme veya iletim durumunu kaydeder. İstemler, araç çıktıları, özel yollar, URL’ler ve kimlik bilgileri olay satırlarına girmez. [Gizlilik ve depolama](privacy.md) bölümüne bakın.

## Eksik kayıtları kontrol edin ve dosyaları silin

Klasörü veya **Stop after** ayarını değiştirmeden önce bekleyen olayları olan her CLI’da **Save now** seçeneğini kullanın. Süreyi uzatsanız bile önceki kayıt sona erer. Diğer CLI’larda bekleyen olaylar kaybolabilir ve kayıt durabilir. Her CLI’da kayıt durumunu tekrar kontrol edin. **Previous** satırında kayıp olay olup olmadığına bakın.

Erişim değişirse veya disk dolarsa bekleyen olay sayısına bakın. Özgün özel klasöre erişimi geri kazanın veya yer açın, ardından yazmayı yeniden deneyin. Klasör değişikliği aynı bitiş zamanı ile ayrı bir kayıt başlatır. İkinci onay ekranını dikkatle okuyun. Bekleyen olaylar kaybolabilir. Tüm olaylar kaydedilmiş olsa bile önceki kaydın sona erdiği doğrulanamayabilir. Eski kayıtlar yerinde kalır. Çökme, zorla çıkış veya sürenin dolması olay kaybına neden olabilir.

Yazıcı bağlantısı kesilirse CLI aynı izni doğrulayana kadar kayıt duraklar. Sonrasında **Recording interrupted** görürseniz kaydetme başarılı olsa bile eksik olaylar olabilir. Önizlemede boşlukları kontrol edin.

**Repair diagnostic settings** seçeneğini görürseniz ve kayıt açıksa önce **Stop and save** seçin. Onaylamadan önce listelenen dosyaları kontrol edin. Onarım, bozuk kayıt iznini kapatır ve bozuk tercihleri varsayılanlara döndürür. Günlükler ve raporlar yerinde kalır. Kayıt kapalı kalır.

Tercihler sıfırlandıysa **Log folder** bölümünü açın. Varsayılan konum için **Use default folder**, daha önce seçtiğiniz bir konum için **Choose local parent** seçin. Tam yolu kontrol edip yeniden bağlanmayı onaylayın. Her klasör için işlemi tekrarlayıp **Review logs** bölümünü açın. CLI bir klasörü doğrulayamıyorsa dosyaları yerinde bırakın.

CLI açılamıyorsa yalnızca size ait olduğunu bildiğiniz özel `log-….jsonl` dosyasını cihazınızdaki düz metin görüntüleyicide inceleyin. Tam satırları okuyun. Yarım kalmış son satırı eksik kabul edin. Tanımadığınız dosyalara, bağlantılara ve denetim dosyalarına dokunmayın. Ham günlükleri çevrimiçi bir görüntüleyiciye yüklemeyin.

**Keep logs** varsayılan olarak yedi gündür. 1, 3, 7 veya 14 gün seçebilirsiniz. Süreyi kısaltmadan önce silinebilecek kapalı kayıtların sayısını kontrol edin. 2 MiB sınırında yeni bir parça başlar. Klasörde en fazla 20 MiB günlük verisi ve 128 parça tutulur. Yer açmak için eski kapalı kayıtlar daha erken silinebilir. Temizlik kayıt sürerken ve bir sonraki başlatmada yapılır.

**Review logs** altında kapalı bir kaydı açıp **Remove this recording** seçin. Silme işlemini inceleyip onaylayın. Bir raporu silmek için rapor satırını ayrıca seçip inceleyin ve onaylayın. Günlük temizliği raporları silmez. Başka yere aldığınız kopyaları ayrıca silmelisiniz. Sohbet ve iş akışı geçmişi korunur.

Kayıt sınırları, saklama süreleri ve dışa aktarma kuralları için [Diagnose mode başvuru belgesine](../../../reference/cli/diagnose-mode.md) bakın.
