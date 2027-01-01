# Sorun giderme

Home veya sohbette `/doctor` ile başlayın. Home'da `/settings install` ile programın yolunu ve yapılandırma katmanlarını inceleyin. İlk hatayı, ilgili kimliği ve başarıyla tamamlandığını bildiğiniz son işlemi kaydedin. Tekrar denemeden önce gerçekleşmiş olabilecek etkileri kontrol edin.

## Home veya bir komut görünmüyor

`relavium` komutunu doğrudan etkileşimli bir terminalde boru hattı, yönlendirme, CI modu veya `--json` olmadan çalıştırın. Yardımda `models` ve `mcp` yoksa [kurulumu](../getting-started/installation.md) veya [kaynak derlemesini](../getting-started/source.md) kontrol edin. `/providers` veya `/run` gibi Home'a özgü komutlar için önce `/exit` ile sohbetten çıkın. Bağımsız sohbetten çıkınca kabuğa dönersiniz.

## Model yanıt vermiyor

- **Anahtar veya bağlantı eksik** — `/providers` içinde **Needs attention** bölümüne bakın. İşletim sistemi anahtarlığının kilidini açıp doğru hesabı kontrol edin. Anahtar değişikliği test yürütmez.
- **Model yok veya uyumsuz** — Hesabın listesini yenileyin. `/models` içinde bağlantı yolunu ve araç gereksinimlerini inceleyin. [Yerel modellerde](../providers/local-models.md) sunucunun çalıştığını ve modelin yüklendiğini doğrulayın.
- **Bağlam çok büyük** — Gereksiz ekleri kaldırıp `/trim` veya `/compact` deneyin. Gerekirse yeni oturum açın. Ücretli bir isteği tekrarlamadan önce [maliyeti](../providers/costs.md) inceleyin.
- **The request exceeds the approved route limit** — Son deneme gönderilmeden durdu. Önceki çağrılar sağlayıcıya ulaşmış olabilir. `/details` kayıtlarını ve ilgili dosyaları kontrol edin. Mesajı kısaltın, ayarladıysanız `max_tokens` değerini düşürün veya `/models` içinde bağlam sınırını kontrol edin.
- **Ücretsiz bağlantıda sonuç belirsiz** — Bu bağlantıda para ayrılmaz. İsteğin ulaşıp ulaşmadığı ve kullanılan token sayısı yine de bilinmeyebilir. Yeniden denemeden önce `/cost` ekranını ve işlemin olası etkilerini kontrol edin.
- **Araç reddedildi** — `/mode`, `/permissions` ve `/details` içindeki gerçek çağrıyı kontrol edin. Web ve MCP ayarlarına ayrı bakın. Kilitli onay için tam görünüm gerekebilir. Mod değişikliği ajana eksik bir aracı eklemez.
- **Geçmişten kaldıramıyorum** — Proje klasöründe Home’a dönün. `/settings maintenance` ile ilgili listeyi açın. Boştaki terminaller açık kalabilir. **In use** görünen işin bitmesini bekleyin veya taslağınızı kaydedip ilgili sohbetten çıkın. Kesinleşmemiş maliyetler de işlemi engelleyebilir. **History is busy** görürseniz biraz bekleyip `v` ile aynı seçimi yeniden inceleyin. Baştan seçmek için `r` tuşuna basın. [Seçimin](../chat/sessions.md) her sayfasını okuyup Enter’a ve ardından Ctrl+Y’ye basın. [Proje arşivleri](privacy.md) için veritabanını kullanan diğer oturumları kapatmanız gerekir.
- **Eksik sohbet veya ad** — Klasörü kontrol edin. Resume filtresini temizleyip referansı **Untitled** veya **Deleted chats** altında arayın. Otomatik ad kullanılamıyorsa [yerel ad düzenleyicisini](../chat/sessions.md) açın. Başarısız veya iptal edilmiş bir öneri de token tüketebilir. `/cost` ile kontrol edin.

## İş akışı kayıp veya takılmış

`/workflows` içinde geçersiz dosyaları inceleyin. UTF-8 kodlamasını, girintileri, kimlikleri, başvuruları ve girdi türlerini kontrol edin. Katalog dışında kaydedilmiş dosyayı içe aktarın. Tamamlanmamış işlerde önce **Attention required**, sonra History bölümüne bakın. Bekleyen kararları, medya işlerini ve asıl hesabı inceleyin.

## İnceleme eksik veya kayıp

[Activity](../agents/delegation.md) ekranında yeni okuyucuların veya harcamanın duraklatılıp duraklatılmadığına bakın. Eksik konumu, ait olduğu bölümü, süre sınırını ve ücret durumunu kontrol edin. İzinleri değiştirmeden önce kalan işi durdurun. Bağlantı kesilirse kontrolü tekrarlamadan önce sonucu belirsiz istekleri sağlayıcının kayıtlarıyla karşılaştırın.

Yerel kayıt açık olan bir pilotta okumaları saklamak istiyorsanız başlamadan önce **Release review with history · fixed scope only** seçeneğini seçin. Aynı proje ve sohbette **Agents** → **Saved reviews** yolunu izleyin. İlgili kaydı açıp **Historical coverage** ile sonucu inceleyin. Yeniden açmak iş başlatmaz. Yarıda kalan incelemede son okumalar eksik olabilir. Activity ekranında **Release review · storage failed** yazıyorsa **Saved reviews** içindeki eksiklere bakın. Yeniden denemeden önce `/cost` ile sağlayıcının kayıtlarını karşılaştırın. Güncel kaynakları ayrıca doğrulayın. Erişim izni veya saklama süresi dolmuşsa sonuç kullanılamayabilir.

Kanıtları kaldırmak için canlı incelemeyi kapatıp kayıtlı incelemeyi açın. Bir konumun üzerine gelip `d` tuşuna basın veya **Remove this review** seçeneğini seçin. Etkilenen tüm konumları kontrol edin. Kalıcı olarak silmek istiyorsanız Enter ve Ctrl+Y ile onaylayın. Kullanım kayıtları ve kesinleşmemiş ücretler kalır.

## Kabuk komutlarıyla

Hatayı güvenle tekrarlayabiliyorsanız [sorunu kaydedin](diagnose-mode.md) ve tek bir olayı inceleyin. Komutu yinelemeden önce gerçekleşmiş olabilecek işlemleri kontrol edin.

```bash
relavium --help
relavium status
relavium gate list
relavium logs RUN_ID --failed
```

İş akışında `1` işlem hatasını, `2` geçersiz çağrıyı gösterebilir. `3` için bekleyen kararı, `5` için doğrulanmamış geçmiş kaydını kontrol edin. `6` başka bir sürecin işi devraldığını gösterebilir. Devam etmeden önce `7` için dış işlemi doğrulayın, `8` için harcama kayıtlarını karşılaştırın. `9` durumunda çıktı iletilememiş olsa bile kayıtlı durumu inceleyin.

Sorun bildirirken derleme, işletim sistemi, komut veya ekranla birlikte hassas bilgilerden arındırılmış küçük bir örnek paylaşın. Kimlik bilgilerini, özel yolları, istemleri ve müşteri verilerini kaldırın. [Komut tanılamasına](../../../reference/cli/commands.md) bakın.
