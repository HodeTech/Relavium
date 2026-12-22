# Maliyet ve sınırlar

Tek mesaj birkaç model çağrısı başlatabilir. Araç sonuçları, ek turlar, alt ajanlar, özetleme, yeniden denemeler ve kontroller kullanımı artırabilir. Büyük projeye geçmeden önce herkese açık küçük bir örnek deneyin.

## Başlamadan sınır koyun

`/settings delegation` içinde bütçeyi seçip Enter’a basın. Tam sayı olarak token sayısını veya `1.50` gibi bir USD tutarını yazın. Enter’a basın, **Effective here** değerini ve dosya yolunu kontrol edip Ctrl+Y ile onaylayın. Bu tercihler projeler arasında geçerlidir. `0` kapalı olarak kaydeder. `d` tercihinizi kaldırır. Daha düşük bir proje veya çalışma alanı sınırı geçerli kalabilir. **warn only** eşiği uyarı verir.

CLI kuyruktaki mesajlar ve yeniden açılan sohbetler dahil her kullanıcı mesajından önce kayıtlı sohbet girdisi ve çıktısını kontrol eder. Tek mesaj sınırı aşabilir. Duraklatıldığında `c` yeniden kontrol eder, sunuluyorsa `b` bütçeyi açar, Esc taslağa döner. Ne zaman göndereceğinizi siz seçersiniz. Her alt ajanın takip görevinden önce ayrı token kontrolü vardır. USD kontrolleri çağrıdan önce yapılır ve doğrulanmış fiyat gerektirebilir. Sohbet maliyeti alt ajanları da içerir. Alt ajan ve USD bütçesi değişiklikleri için sohbeti yeniden açın.

## Harcamaları inceleyin

`/cost` ile toplam token sayısını, model tahminlerini ve eksik ya da bekleyen kayıtları karşılaştırın. Toplam, alt ajanları ve [ad isteklerini](../chat/sessions.md) de içerdiği için kayıtlı sohbet sayacını aşabilir. Sohbet adı için ayrı kontrolde kesinleşen ad ve sohbet tokenları toplanır. Vazgeçilen öneriler de sayılır. Fiyatı bilinmeyen çağrılar ücretli olabilir. `/cost --receipts` sonucu kesinleşmemiş USD kayıtlarını açar. Çağrıyı yinelemeden önce isteğin gönderildiği sağlayıcı hesabını kontrol edin. Kalan krediyi ve ayrı arama ücretlerini sağlayıcıdan doğrulayın.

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
