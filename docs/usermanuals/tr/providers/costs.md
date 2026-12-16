# Maliyet ve sınırlar

Tek mesaj birkaç model çağrısı başlatabilir. Araç sonuçları, ek turlar, alt ajanlar, özetleme, yeniden denemeler ve kontroller kullanımı artırabilir. Büyük projeye geçmeden önce herkese açık küçük bir örnek deneyin.

## Başlamadan sınır koyun

`/settings delegation` bölümünü açın. Sohbet ve alt ajan maliyet bütçelerini ABD doları, token bütçelerini tam sayı olarak girin. Bu bütçeler başlangıçta kapalıdır. Sıfır değeri ilgili bütçeyi kapatır. Yeni veya yeniden açılan oturumda uygulanan değerleri kontrol edin. Proje sınırları düşürebilir.

Maliyetler sağlayıcı çağrısından önce kontrol edilir. Token denetimi tur sınırlarında yapıldığından tek bir tur kalan token miktarını aşabilir. Alt ajan başına belirlenen bütçe birden fazla ajana ayrı ayrı uygulanabilir. Eş zamanlı ajan sayısını ve görev derinliğini de sınırlayın. Tur, araç ve web sınırları için `/settings limits` kullanın.

## Harcamaları inceleyin

`/cost` ile oturum ve model toplamlarına bakın. `/cost --receipts` ile bekleyen dolar kayıtlarını sağlayıcı hesabınızla karşılaştırın. Zamanı, modeli, bağlantıyı ve tutarı kontrol edin. Maliyetin bilinmemesi kullanımın ücretsiz olduğunu göstermez. Sonucu belirsiz çağrıyı tekrarlamadan önce sağlayıcının fatura kayıtlarına bakın. Arama ücretleri ayrı olabilir.

## Bütçe nedeniyle duraklayan iş akışını yönetin

Home’da aşağı oka basın. **Attention required** bölümünden bütçe bekleyen çalıştırmayı Enter ile açın. Ek tutarı ve düğümü inceleyin. Ctrl+Y bu yürütme için gösterilen tutarı onaylar. Ctrl+N çalıştırmayı iptal ederek başarısız sonlandırır. Esc kararı beklemede bırakır. Yerleşik bir modelin fiyatını değiştirmek için Home’da `/pricing` açın. Önce hesabınızdaki birim fiyatı doğrulayın.

## Kabuk komutlarıyla

Kaydedilmiş ek harcama iznini inceleyin. Yalnızca tam olarak bu tutarı kabul ediyorsanız aşağıdaki alanları doldurun. Sohbet ayarlarında dolar girilirken bu komut kayıtta görünen mikro sent cinsinden tam sayıyı bekler.

```bash
relavium status RUN_ID
relavium budget resume RUN_ID --gate GATE_ID --approve-amount AMOUNT_IN_MICROCENTS
```

Reddetmek için ikinci komut yerine `relavium budget resume RUN_ID --gate GATE_ID --abort` kullanın. Çalıştırma başarısız olarak sonlanır. Onay kayıtlı tutarı kapsar ve toplam sınır geçerli kalır. Fiyat güncel değilse veya bilinmiyorsa tutar tahmin etmeyin. [İnsan onayı](../workflows/approvals.md) için farklı bir komut kullanılır.

[Ayarlara](../../../reference/cli/settings.md) ve [iş akışı bütçelerine](../../../reference/contracts/workflow-yaml-spec.md) bakın.
