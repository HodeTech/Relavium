# Modeller ve kataloglar

Göreve ve ücreti karşılayacak hesaba uygun bir model seçin. Bir modelin dizinde görünmesi, hesabınızın erişimi, bağlam sınırları, akış veya araç desteği hakkında tek başına yeterli bilgi vermez.

## Seçimin kapsamını belirleyin

1. Home'da `/models` yazın. Ad veya tam kimlikle arayın. Sağlayıcıyı, hesabı, API yolunu, sınırları, araç desteğini ve fiyat durumunu inceleyin.
2. Sunulduğunda sıradaki sohbeti veya varsayılan seçimi kullanın. Değişikliğin kullanıcıya mı projeye mi uygulanacağını kontrol edin. Projenin varsayılanı kişisel tercihin önüne geçebilir.
3. Açık konuşmanın modelini değiştirmek için **This chat** seçin. Önce geçmiş ve bağlam uyarısını okuyun. Önceki içerik yeni sağlayıcıya gidebilir. Değişiklik onaylanana kadar bekleyin.

Geçiş için sohbetin boşta ve giriş alanının boş olması gerekir. Önce ekli raporları gönderin veya kaldırın. Hesap değişince modeli seçip sunuluyorsa **Reconnect this chat** kullanın. Aynı ad hesabın aynı olduğunu göstermez. [Alt ajan izinlerini](../agents/delegation.md) ayrıca kontrol edin.

Özel bir ajanın kendi modeli olabilir. Yeni varsayılanın mevcut oturumu etkilediğini düşünmeden önce `/agent` ile kontrol edin. Favoriler, takma adlar ve gizleme işlemi listeyi düzenler. Erişim sağlamaz.

Listede modeli, sağlayıcıyı ve bağlam penceresini (`ctx`) karşılaştırın. Fiyat durumunu görmek için satırı seçin. Bağlantının sınırı bilinmediğinde sayının önündeki `(catalog)` etiketi katalogdaki referans değeri gösterir. Bu sayı yalnızca karşılaştırma içindir. Bağlantının kapasitesini, fiyatını veya modelin bir görevde kullanılıp kullanılamayacağını belirlemez. Büyük bir istekten önce **Model details** bölümünü inceleyin. `Context unknown` gösterilecek bir sayı bulunmadığı anlamına gelir.

## Modeli bulamıyorsanız

- **Seçim listesinde yok** — Gizli öğelere ve `/providers` içindeki **Needs attention** bölümüne bakın. Bağlı hesabın listesini yenileyin. Sağlayıcının listelediği bir modelin yerleşik sohbet için araç desteği henüz doğrulanmamış olabilir.
- **Bu görev için kullanılamıyor** — Gereken yetenekleri seçtiğiniz bağlantının destekledikleriyle karşılaştırın. Metin kabul eden bir model araç çağrılarını desteklemeyebilir.
- **Cost unverified** — Sağlayıcı ücret alabilir. Devam etmeden önce [maliyet ve sınırları](costs.md) inceleyin.
- **Credit billing unverified** — Sağlayıcı ücreti kredi cinsinden hesaplar. Sohbet için tarifenin, kredi sınırının ve kullanım raporlamasının doğrulanması gerekir.

## Listeleri gerektiğinde yenileyin

Home’da `/providers` içinde bağlı hesabı açın. **Refresh account models** destekleniyorsa o hesaptaki modelleri yeniden listeler. Bu işlem sağlayıcıyla bağlantı kurar.

Kurulum bilgilerini güncellemek için `/settings catalog` içinde **Signed catalog** seçin. Mevcut katalog çevrimdışı da kullanılabilir. **Check for updates** ile devam etmeden önce sunucuyu ve gönderilecek bilgileri kontrol edin. Enter’a basıp Ctrl+Y ile onaylayın. **Review changes** ile değişiklikleri inceleyin. Katalog güncellemek hesabınıza erişim sağlamaz veya fiyatları doğrulamaz.

[Model seçimi](../../../reference/cli/provider-and-model-management.md) ve [imzalı katalog](../../../reference/shared-core/signed-model-catalog.md) başvurularına bakın.

## Kabuk komutlarıyla

Büyük harfli alanlara bağlantınızdaki tam kimlikleri girin. Yerel inceleme sunucunun çalıştığını kanıtlamaz.

```bash
relavium models explain MODEL_ID --provider PROVIDER_ID
relavium catalog status --json
relavium catalog verify
```

Hesap listelerini yenilemek için `relavium models refresh` kullanın. İmzalı kataloğu güncellemek için `relavium catalog update`, farkları görmek için `relavium catalog diff` kullanın. Projenin model tercihini kaldırmak istiyorsanız proje dizininde `relavium models default inherit --scope project` çalıştırın.
