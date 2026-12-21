# Sohbeti sürdürme ve yönetme

Oturum kimliği konuşmayı, çalıştırma kimliği bir iş akışının yürütülmesini belirtir. Bu komutlar için oturum kimliğini, [günlükler için çalıştırma kimliğini](../workflows/runs.md) kullanın.

## Önceki konuşmaya dönün

Home’da veya Home üzerinden açtığınız sohbette `/resume` yazın. Bağımsız sohbet için terminalde `relavium chat resume` komutunu kullanın. Sayfalar arasında yukarı ve aşağı oklarla ilerleyin, yazmaya başlayarak listeyi süzün. Tab klasör kapsamını değiştirir. İşlem yapmak için sohbetin klasörüne dönün. Eski bir ad gizliyse filtreyi temizleyip referans, tarih ve ajanı karşılaştırın. Benzer satırlar arasında tahminde bulunmayın. Enter seçili sohbeti açar. Seçtiğiniz sohbet değişir veya kaybolursa yön tuşlarıyla tekrar seçin ve Enter’a basmadan önce referansı kontrol edin.

Devam etmeden önce geri yüklenen mesajları, ajanı ve bağlantıyı inceleyin. Yarım kalan turdan bir kesinti işareti kalabilir. İşi tekrarlatmadan önce dosyaları veya dış hizmetleri kontrol edin. `/activity` içindeki önceki alt ajan özetlerini açmak ajanları yeniden başlatmaz.

## Mesaj göndermeden ad değiştirin

CLI ilk anlamlı görevinizden cihazda en fazla 40 karakterlik kısa bir ad çıkarır. Nezaket ifadelerini atlayıp ana konuyu öne alabilir. Bu işlem modele istek göndermez ve mevcut adları değiştirmez. Yalnızca selam verdiyseniz **Untitled** görebilirsiniz. Çevrimdışıyken Resume’da satırı seçin. Ctrl+R veya Ctrl+X ardından **Rename** kullanın. Boştaki sohbette `/rename` veya `/rename KDV incelemesi` yazın. Ctrl+X ardından `r` mevcut taslağınızı korur.

Tek satırda 1–80 görünür karakter yazın. Birleşik karakterler 512 bayt veya 256 UTF-16 birimi sınırına daha erken ulaşabilir. Tab tuşuna basın, adın tamamını okuyun. **Save name** üzerinde Enter ile kaydedin veya **Keep this name** ile mevcut adı otomatik değişikliklerden koruyun. Esc iptal eder. Ad başka bir yerde değiştiyse yeniden yükleyip karşılaştırın. Resume’da tam adı yapıştırıp sonucu kontrol edin. Ad değişse de dışa aktarılan iş akışının kimliği korunur. Dışa aktarmadan önce konuşmada özel bilgiler olup olmadığını kontrol edin. Resume’da Ctrl+X tuşlarına basıp **Review export** seçeneğini açın. Hedefi ve varsa üzerine yazılacak dosyayı görürsünüz. Bu ekranda YAML içeriği gösterilmez. Onayladığınızda konuşma metnini içerebilen dosya hemen yazılır. Konum paylaşılıyorsa veya emin değilseniz iptal edin. Kaydedilen [iş akışını](../agents/authoring.md) çalıştırmadan veya paylaşmadan önce inceleyin.

## Sohbetlere modelin ad verip veremeyeceğini seçin

`/settings requests` altında **Automatic chat titles** başlangıçta kapalıdır. Derlenmiş CLI, kullanıcı kimliği denetimi ve anahtar gerektirmeyen, fiyatı sıfır olarak doğrulanmış, yeterli kapasiteye sahip onaylı bir yerel model gerekir. Windows’ta kullanılamaz. Hesabı, ayar dosyasını ve içeriği okuyun. Enter’a basın, ardından Ctrl+Y ile onaylayın. İzin, bu CLI sürecinde aynı bağlantıyla tüm projelerde açılan yeni sohbetleri kapsar. Yeniden başlattığınızda veya bağlantı değiştiğinde tekrar inceleyin.

CLI boştayken sabit bir talimatla ilk uygun kayıtlı görevinizin en fazla 2 KiB’ını bir kez gönderebilir. Yazmaya başlamak veya ad düzenleyicisini açmak bu denemeyi iptal eder. Açık sohbette `/rename` içinde Ctrl+G, otomatik adlandırma kapalıyken de **Suggest from recent messages** ekranını açar. Alıcıyı ve en fazla üç mesajı (toplam 2 KiB) okuyun. Metin veya alıcı bilgisi onay kartına tam sığmazsa CLI taslağınızı korur ve hiçbir şey göndermez. Bu durumda adı elle düzenleyin. Kart açıldığında Ctrl+Y tek isteği onaylar. **Use suggestion** alanı doldurur. Ayrıca kaydetmeniz gerekir. Vazgeçtiğiniz öneri de [token tüketebilir](../providers/costs.md).

Ayarı kapatın veya **Reset title permission** kullanın. Başka bir CLI’da görünüyorsa **Stop earlier title permission** seçin. Eski sürüme dönmeden önce işlemin başarılı olduğunu doğrulayın. Daha önce gönderilen istek kullanıma yansıyabilir. Kayıtlı adlar kalır. Genel tercihleri sıfırlamak bu izni değiştirmez.

## Sohbetleri kaldırın veya geri yükleyin

Home’da `/settings maintenance` → **Chat history** açın. `/` ile filtreleyin. Tek satır için Enter, birden fazla sayfada seçim için Boşluk kullanın (`n` daha eski, `b` daha yeni). Seçim işlemleri için `a` tuşuna basın. Filtre boşken tüm klasörü inceleyebilirsiniz. 2.048 uygun veya 20.000 incelenen sohbet sınırı aşılırsa daha küçük gruplar seçin. Açık sohbetler, saklanan taslaklar ve kesinleşmemiş ücretler kaldırmayı engelleyebilir.

Yerel bağlantıda ücretin sıfır olduğu doğrulanırsa eksik token sayıları tek başına sohbeti kaldırmanızı engellemeyebilir. Sohbeti geri yükledikten sonra kullanım raporu hâlâ eksik sayılar gösterebilir.

Son sayfaya kadar okuyup Enter’a basın. **Move to Deleted chats** için Ctrl+Y, sohbetleri tutmak için Ctrl+N, geri dönmek için Esc kullanın. Sohbetler diskte kalır ancak normal listelerde, Resume’da ve dışa aktarmada görünmez. **Open Deleted chats** ile istediklerinizi seçin ve **Restore chats** işlemini aynı şekilde inceleyin. Sayıyı kontrol edip Resume’ı yeniden açın. Çalıştırmalar ve [proje arşivleri](../reference/privacy.md) ayrı tutulur.

Diğer terminaller açık kalabilir. Eski bir sürümde model değiştiriyor veya araçları yeniliyorsanız o sohbeti taşımadan önce işlemin bitmesini bekleyin.

- **In use** görünen sohbet korunur. Taslağınızı kaydedin, çalışmayı bitirin ve o sohbetten çıkın. Listeyi `r` ile yenileyin.
- Onaydan sonra **History is busy** görürseniz yazma işlemi başlamamıştır. Biraz bekleyip `v` ile aynı sohbetleri yeniden inceleyin. Bu sırada yeni sohbetler seçime eklenmez.
- **History changed** görürseniz seçimi yeniden inceleyin. Seçtiğiniz bir sohbet değiştiyse `r` ile listeyi baştan açın. Listeyi kontrol ettikten sonra yeniden onaylayın.
- CLI daha küçük bir grup önerirse `r` ile listeye dönün. Boşluk tuşuyla daha az sayıda sohbet seçip birlikte inceleyin.

İşlem tamamlandığında `d` silinenler listesini açar. Geçmiş yenilenemedi uyarısı alırsanız işlemi yinelemeden önce her iki listeyi kontrol edin.

## Yeni mesaja yer açın

- `/context` ile bağlamı ve talimatları inceleyin. Uzun konuşmalarda geçerli modelin bağlam penceresini kontrol edin.
- `/compact` önceki bağlamı bir modele özetletir. Ücret doğurabilir ve bazı ayrıntılar atlanabilir. Sonrasında kesin kabul ölçütlerini tekrar belirtin.
- `/trim 12` model çağırmadan bağlamı son mesajlarla sınırlar. Kullanıcı mesajından başlamak için fazladan bir mesaj korunabilir.
- `/clear` ile Ctrl+Y onayından sonra yeni sohbet başlar. Esc mevcut sohbeti korur. Kayıtlı mesajlar geçmişte kalır. Bu işlemler hassas verileri silmez.

## Yararlı kısımları saklayın

Konuşmayı terminal geçmişinde okumak için `/scrollback`, desteklenen panoya almak için `/copy` kullanın. İki işlem de özel içeriği açığa çıkarabilir. Tekrar kullanacağınız bir süreç için [iş akışını dışa aktarıp gözden geçirin](../agents/authoring.md). Kalıcı tercih için [not kaydedin](context.md).

[Sohbet davranışı](../../../reference/cli/chat-session.md) ve [yerel geçmiş](../reference/privacy.md) bölümlerine bakın.

## Kabuk komutlarıyla

Kabukta `SESSION_ID` yerine listedeki tam kimliği yazın.

```bash
relavium chat list
relavium chat resume SESSION_ID
```

`relavium chat --continue` bu dizinin son oturumunu hedefler.
