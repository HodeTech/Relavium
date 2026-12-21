# Web araştırması

Etkileşimli sohbette araç destekleyen bir modelle yerleşik ajanı kullanın. Standart geliştirme sürümünde arama ve herkese açık sayfaları okuma desteklenir. Üretim ortamı doğrulaması henüz tamamlanmamıştır. `--config` ile başlatırsanız bu yerleşik özellikler devre dışı kalır.

## Sayfa okuyun veya arama yapın

`/settings web` veya `/permissions` ardından `w` kullanın. Arama için `s`, sayfa okuma için `p` tuşuna basın. Projeyi, cihaz iznini, hesabı ve etkin durumu kontrol edin. Seçili hizmet ek işlem gerektirebilir.

> https://relavium.ai/ sayfasını oku ve hangi örneklerin simülasyon olduğunu söyle. Sayfada açıkça yazılanlarla kendi yorumunu ayrı belirt.

Onaydan önce istek kartını okuyun. Hedef site sayfanın yolunu ve sorgusunu alır. Okuyucu herkese açık HTTPS adreslerini kullanır, yönlendirmeleri izlemez ve bazen yalnızca bir kesit döndürür. Adresiniz yoksa önce arama isteyin. Bir arama sonucu sayfanın okunduğunu kanıtlamaz. Gerçek çağrıyı `/details` ile kontrol edin.

## Arama hesabı seçin

Arama sorgunuzu tek bir Exa bağlantısına gönderir. Hata olursa bağlantı kendiliğinden değişmez. Varsayılan seçenek hesap gerektirmeyen Exa MCP’dir. Kendi hesabınız için **With my search key** → **Save key** seçin. Bilgileri okuyup Enter ve ardından Ctrl+Y ile onaylayın. Anahtarı maskeli alana girin. Test isteğe bağlıdır ve kredi tüketebilir. Etkinleştirmek için **Use in this project** seçip ayrıca onaylayın. **Without an account** kayıtlı anahtarı korur.

## Ayarlarda “Permission store changed” görünüyorsa

Relavium önceki izinlerinizi saklayan dosyayı doğrulayamadı. Arama sorgusu gönderilmedi. Bu proje için yeniden seçim yapmak üzere `/settings web` ekranını açın, `s` tuşuna basın ve **Without an account** seçeneğini açın. Açıklamanın tamamını okuyup Enter, ardından Ctrl+Y ile onaylayın. Yeni aramaları engellemek için **Turn off search** seçeneğini kullanın.

Bu seçim yalnızca hesapsız aramayı açar. Dosya doğrulanamadığı sürece kayıtlı anahtarlar, bağlı MCP araçları ve sayfa okuma kullanılamaz. Sunuluyorsa **Refresh tools** ile araçları yenileyin veya yerleşik ajanla yeni bir sohbet açın. Önceki mesajınız tekrar gönderilmez. Arama isteğinizi yeniden yazın.

## İstekleri sınırlayın

Ask, Plan ve Accept Edits uygun yerleşik araştırma isteklerini ayrı kartlarda gösterir. Sürüm 6 risk onayı verildiğinde Auto olağan istekleri sormadan yapabilir. İşaretlenen isteklerde yine onay istenebilir. Özel metinleri, erişim anahtarlarını ve iç ağ adreslerini kullanmayın.

`/settings limits` içinde mesaj başına arama ve sayfa sayılarını ayrı ayrı ayarlayın. Off ilgili sayı sınırını kaldırır. Gönderilen istek başarısız olsa da sayılır. Web access içinde aramayı ve sayfa okumayı ayrı ayrı kapatın. Gönderilmiş çağrılar tamamlanabilir. Araçları yenilemek için sohbeti yeniden açın veya mesajlar arasında seçenek sunuluyorsa `/permissions` ardından `t` ve Enter kullanın. Yenileme oturum izinlerini sonlandırabilir.

[Etkileşimli web erişimine](../../../reference/cli/chat-session.md) ve [MCP araçlarına](mcp.md) bakın.
