# Sağlayıcı bağlama

Model istekleri sağlayıcıya gider. Kontrolünüzde bir hesap kullanın veya [yerel sunucu bağlayın](local-models.md). Sağlayıcı çağrıları ücretlendirebilir. Anahtarsız iş akışı için ikisi de gerekmez.

Kurulum bir anahtar bulursa bağlanmadan önce **Review source** ile kaynağını kontrol edin. Kullanmak istemiyorsanız **Not now** seçip [yerel örneği deneyin](../getting-started/first-run.md).

## Uzak hesap ekleyin

1. `relavium` ile Home'u açıp `/providers` yazın. **Add from catalog** ile sağlayıcınızı arayın. İlk sohbet için sohbet modeli sunan, desteklenen bir bağlantı seçin.
2. Hedefi, bağlantı yolunu, kimlik bilgisinin kaynağını ve ücretlendirmeyi inceleyin. Adres ve hesabın istediğiniz hizmete ait olduğunu doğrulayın. Tanımadığınız özel bir adres görürseniz iptal edin.
3. İstendiğinde API anahtarını maskeli alana girin. Yerleşik bağlantı kurulumu **Close** ile sonlandığında erişim henüz sınanmamış olabilir.
4. **Connected** bölümünde bağlantıyı yeniden açın. Destekleniyorsa **Refresh account models** ile sağlayıcıdan hesabınıza açık modelleri alın. **Test a model** ayrıca ücret doğurabilecek bir istek gönderir.
5. `/models` ile [model seçin](models.md). Durum satırını kontrol edip kısa bir [deneme mesajı](../chat/chat.md) gönderin.

## Erişimi değiştirin veya kaldırın

Anahtarı değiştirmek veya sağlayıcıyı devre dışı bırakmak için `/providers` içinde hesabı açın. Önce etkilenen modelleri inceleyin. Anahtar açığa çıktıysa sağlayıcı tarafında da iptal edin. Ortam değişkenlerindeki kimlik bilgilerini kontrol edin.

Özel bağlantı için hedefi ayrıca inceleyin. İçe aktarılan taslak, bağlantı onayı ve kimlik bilgileri tamamlanana kadar etkinleşmeyebilir. [Sağlayıcı yönetimine](../../../reference/cli/provider-and-model-management.md) bakın.

## Kabuk komutlarıyla

Yeni bir yerleşik Anthropic bağlantısı için gizli bilgi yöneticiniz bu kabukta `ANTHROPIC_API_KEY` değişkenini ayarladıysa değerini standart girdiden iletin. Önce kabukta komut izlemeyi kapatın. Bu örnekte değişkeni kabuk okur.

```bash
relavium provider add anthropic
printf '%s\n' "$ANTHROPIC_API_KEY" | relavium provider set-key anthropic
```

Ücretli test istemeden yerel kaydı ve önceki kontrolleri inceleyin.

```bash
relavium provider list
relavium provider checks
relavium models
```

Anahtar işletim sisteminin anahtarlığında tutulur. Anahtarlığa erişilemiyorsa kilidini açın veya erişimi düzeltin. Anahtarı mesajlara, ayar dosyalarına veya komut argümanlarına yazmayın.

Özel bir tanımı içe aktarmadan önce `relavium provider validate FILE` komutunda `FILE` yerine dosya yolunu yazıp doğrulayın. Yerleşik Anthropic bağlantısının yerel anahtarını kaldırmak için `relavium provider remove-key anthropic` kullanın.
