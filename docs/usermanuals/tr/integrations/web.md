# Web araştırması

Etkileşimli sohbette araç destekleyen bir modelle yerleşik ajanı kullanın. Standart geliştirme sürümünde arama ve herkese açık sayfaları okuma desteklenir. Üretim ortamı doğrulaması henüz tamamlanmamıştır. `--config` ile başlatırsanız bu yerleşik özellikler devre dışı kalır.

## Sayfa okuyun veya arama yapın

`/permissions` açıp `w` ile **Web access** bölümüne girin. Bu proje için **Read pages** ve **Search the web** ayarlarını inceleyin. Her biri ayrı açılıp kapatılır. Önceki kısıtlamalar geçerli olabilir. Yalnızca ihtiyacınız olanı seçin.

> https://relavium.ai/ sayfasını oku ve hangi örneklerin simülasyon olduğunu söyle. Sayfada açıkça yazılanlarla kendi yorumunu ayrı belirt.

Onaydan önce istek kartını okuyun. Hedef site sayfanın yolunu ve sorgusunu alır. Okuyucu herkese açık HTTPS adreslerini kullanır, yönlendirmeleri izlemez ve bazen yalnızca bir kesit döndürür. Adresiniz yoksa önce arama isteyin. Bir arama sonucu sayfanın okunduğunu kanıtlamaz. Gerçek çağrıyı `/details` ile kontrol edin.

## Arama hesabı seçin

Varsayılan arama, hesap gerektirmeyen Exa MCP bağlantısını kullanır. Arama hizmeti sorguyu alır. Kendi Exa hesabınız için `/permissions` açın, ardından `w` ve `s` tuşlarına basın. **With my search key** ve **Save key** seçin. Maskeli alanı kullanın. **Use in this project** ayrıca onay gerektirir. Test ve arama kredi tüketebilir.

## İstekleri sınırlayın

Ask, Plan ve Accept Edits uygun yerleşik araştırma isteklerini ayrı kartlarda gösterir. Sürüm 6 risk onayı verildiğinde Auto olağan istekleri sormadan yapabilir. İşaretlenen isteklerde yine onay istenebilir. Özel metinleri, erişim anahtarlarını ve iç ağ adreslerini kullanmayın.

`/settings limits` ile her tur için arama ve sayfa sayılarını ayrı sınırlayın. Off, sayı sınırının kapalı olduğunu gösterir. Sohbeti yeniden açın veya sunuluyorsa `/permissions` içindeki **Refresh tools** seçeneğini kullanın. Gönderilen istek başarısız olsa da sayılır. Erişimi kesmek için Web access içinden kapatın.

[Etkileşimli web erişimine](../../../reference/cli/chat-session.md) ve [MCP araçlarına](mcp.md) bakın.
