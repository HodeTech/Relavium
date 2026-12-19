# Gizlilik ve depolama

Yerel öncelikli çalışma, iş akışı motorunun ve geçmişin bilgisayarınızda olması demektir. Model isteği, web araması, sayfa okuma, komut, uzak MCP çağrısı veya harici araç üzerinden veri dışarı gidebilir.

## Projeyi açmadan önce

1. Home'da dizini kontrol edin. `/settings install` ile etkin yapılandırmaya bakın. `/models` ile veriyi alacak hizmeti, `/mode` ile başlangıç modunu kontrol edin.
2. `/permissions` içinde özellikle web ve MCP erişimini inceleyin. Depo talimatlarını ve becerileri onaylamadan önce okuyun.
3. Herkese açık küçük bir örnekle başlayın. `/context` ile talimatlara, `/notes` ile kayıtlı bilgilere ve `/details` ile araç çağrılarına bakın. Yerel model de uzak araçlarla çalışabilir.
4. Model değiştirirken veya görev devrederken yeni alıcının önceki bağlamı görmesinin uygun olup olmadığını değerlendirin.

## Diskte neler tutulur?

[Tanılama modu](diagnose-mode.md) başlangıçta kapalıdır. Açıldığında aynı kullanıcı dizini altındaki farklı projelerden teknik olayları kaydedebilir. Günlükler ve destek raporları özel düz metin dosyalarıdır. Raporları günlüklerden ve geçmişten ayrı silin.

- **Sağlayıcı kimlik bilgileri** işletim sistemi anahtarlığını kullanır. Etkileşimsiz işler ortam değişkenlerini kullanabilir. Yerel kaydı kaldırın ve açığa çıkan anahtarları sağlayıcıda iptal edin.
- **Geçmiş** `~/.relavium/history.db` içinde dosya izinleriyle korunur ve şifrelenmez. Mesajlar, araç sonuçları ve çalıştırma kayıtları özel içerik barındırabilir.
- **Notlar** `~/.relavium/notes-v1/` altında tutulur. Proje ve genel kayıtları ayrı inceleyin.
- **Dışa aktarılan dosyalar** ve kopyalanan konuşmalar özel metin içerebilir. Git'e eklemeden, CI çıktısı yüklemeden veya ekran görüntüsü paylaşmadan önce kontrol edin.
- **Sohbet adları** ilk görevinizi içerebilir. Gizlenen eski adlar diskte kalabilir. [Ad değiştirmek](../chat/sessions.md) önceki dosyaları ve dışa aktarma adlarını korur. Model önerileri ayrı izin gerektirir. **Deleted chats** geri alınabilir ve diskte alan açmaz. Sohbetleri proje arşivlerinden ayrı olarak buradan geri yükleyin.

Home’da `/settings maintenance` ile [iş akışı çalıştırmalarını](../workflows/runs.md) ve [ajan özetlerini](../agents/delegation.md) tek tek veya topluca gizleyebilirsiniz. Bir çalıştırmayı gizlemek iş akışı dosyasını değiştirmez ve disk alanı açmaz. Silinenler dahil sohbet başına en yeni 32 özet saklanır.

## Arşivleyin ve geri yükleyin

Home'da `/settings maintenance` bölümünden **Archive local history** seçin. Onaydan önce bu projenin sonuçlanmış kayıtlarına bakın. İşlem bunları History ve Resume ekranlarından gizler ve diskte tutar. Disk alanı açmaz. **Restore archived history** ile geri yükleyebilirsiniz. Gerekirse veritabanını kullanan diğer Relavium süreçlerini kapatıp önizlemeyi yenileyin.

Tercihleri sıfırlama, `/clear` kullanma ve programı kaldırma, kayıt silmeden ayrı işlemlerdir. [Bakım](../../../reference/cli/settings.md) ve [geçmişin depolanması](../../../decisions/0050-cli-history-db-at-rest-posture.md) belgelerine bakın.

## Kabuk komutlarıyla

`relavium --config PATH` kullanıcı ayarları için belirttiğiniz dosyayı açar. Proje ayarları yine uygulanabilir. `relavium --allow-fs-root DIRECTORY` ile mevcut bir dizinin mutlak yolunu belirtmek o çalıştırmadaki dosya erişimini genişletebilir. Yalnızca gereken dizini seçin. İş akışının `run` komutu bu seçeneği kabul etmez.

Eski sürümlerden kalan geçici medya dosyaları için `relavium media prune-temporaries --help` çıktısına bakın. Silmeden önce bu dosyaları üreten eski süreçlerin tümünü durdurun. Bu işlem sohbet geçmişini temizlemez.
