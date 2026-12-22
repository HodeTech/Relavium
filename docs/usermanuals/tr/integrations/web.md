# Web araştırması

Etkileşimli sohbette araç destekleyen bir modelle yerleşik ajanı kullanın. Standart geliştirme sürümünde arama ve herkese açık sayfaları okuma desteklenir. Üretim ortamı doğrulaması henüz tamamlanmamıştır. `--config` ile başlatırsanız bu yerleşik özellikler devre dışı kalır.

## Sayfa okuyun veya arama yapın

`/settings web` veya `/permissions` ardından `w` kullanın. Arama için `s`, sayfa okuma için `p` tuşuna basın. Projeyi, cihaz iznini, hesabı ve etkin durumu kontrol edin. Seçili hizmet ek işlem gerektirebilir.

> https://relavium.ai/ sayfasını oku ve hangi örneklerin simülasyon olduğunu söyle. Sayfada açıkça yazılanlarla kendi yorumunu ayrı belirt.

Onaydan önce istek kartını okuyun. Hedef site sayfanın yolunu ve sorgusunu alır. Okuyucu herkese açık HTTPS adreslerini kullanır, yönlendirmeleri izlemez ve bazen yalnızca bir kesit döndürür. Adresiniz yoksa önce arama isteyin.

`web_search ✓ completed` ifadesi, arama hizmetinden metin geldiğini gösterir. Arama sırasında bağlantılardaki sayfalar açılmaz. Gelen metni `/details` ile inceleyebilir, bir bilgiyi doğrulamak için ajandan ilgili sayfayı okumasını isteyebilirsiniz.

Bir arama başarısız olursa o turda yeni arama yapılmaz. Model önceki sonuçlarla yanıt verebilir. **Skipped**, o isteğin gönderilmeden atlandığını belirtir. Ayrıntılar için başarısız çağrıyı `/details` ile açın. Hizmet hatası ve hız sınırı ayrı gösterilir.

## Arama hesabı seçin

Arama sorgunuzu tek bir Exa bağlantısına gönderir. Hata olursa bağlantı kendiliğinden değişmez. Varsayılan seçenek hesap gerektirmeyen Exa MCP’dir. Kendi hesabınız için **With my search key** → **Save key** seçin. Bilgileri okuyup Enter ve ardından Ctrl+Y ile onaylayın. Anahtarı maskeli alana girin. Test isteğe bağlıdır ve kredi tüketebilir. Etkinleştirmek için **Use in this project** seçip ayrıca onaylayın. **Without an account** kayıtlı anahtarı korur.

## Ayarlarda “Permission store changed” görünüyorsa

Yerel izin dosyasının kimliği kayıtla eşleşmiyor. Önceki anahtarlar ve izinler kullanıma kapalı kalır. Ayarları açmak arama başlatmaz. `/settings web` ekranında `s` tuşuna basın.

- Bu projede hesapsız arama için **Without an account** seçeneğini onaylayın.
- Ücretli arama için **With my search key** → **Save key** yolunu izleyin. Anahtarı maskeli alana yeniden girin. Ayrı bir hesap kaydı oluşturulur. Etkinleştirmek için **Use in this project** seçeneğini ayrıca onaylayın. **Test key** isteğe bağlıdır ve kredi harcayabilir.
- Aramayı kapatmak için **Turn off search** seçeneğini kullanın.

Sayfa okuma ve bağlı MCP araçları kullanıma kapalı kalır. Varsa **Refresh tools** seçeneğini kullanın veya yerleşik ajanla yeni bir sohbet açın. Relavium eski sorguları yeniden göndermez. İzin dosyasını geri yükleyecekseniz önce **Remove key** ile ayrı kaydettiğiniz anahtarı kaldırın. Geri yüklemeden sonra bu anahtara erişemeyebilirsiniz.

## İstekleri sınırlayın

Ask, Plan ve Accept Edits uygun yerleşik araştırma isteklerini ayrı kartlarda gösterir. Sürüm 6 risk onayı verildiğinde Auto olağan istekleri sormadan yapabilir. İşaretlenen isteklerde yine onay istenebilir. Özel metinleri, erişim anahtarlarını ve iç ağ adreslerini kullanmayın.

`/settings limits` içinde mesaj başına arama ve sayfa sayılarını ayrı ayrı ayarlayın. Off ilgili sayı sınırını kaldırır. Gönderilen istek başarısız olsa da sayılır. Web access içinde aramayı ve sayfa okumayı ayrı ayrı kapatın. Gönderilmiş çağrılar tamamlanabilir. Araçları yenilemek için sohbeti yeniden açın veya mesajlar arasında seçenek sunuluyorsa `/permissions` ardından `t` ve Enter kullanın. Yenileme oturum izinlerini sonlandırabilir.

[Etkileşimli web erişimine](../../../reference/cli/chat-session.md) ve [MCP araçlarına](mcp.md) bakın.
