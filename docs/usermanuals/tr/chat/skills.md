# Beceri kullanma ve oluşturma

Beceri (skill), gerektiğinde sizin veya modelin açabildiği tekrar kullanılabilir bir yöntemdir. Ajanın her sürüm notunu aynı adımlarla incelemesine yardımcı olur. Model seçmez veya araç yetkilerini genişletmez.

## Mevcut bir beceriyi deneyin

Sohbette `/skills` açın. Sağ ve sol oklarla **Skills**, **Rules**, **Built-in** ve **Import** sekmelerine bakın. Açıklama ve kaynağı okuyun. Enter hazır beceriyi kullanır veya incelemeyi başlatır. Home'da Enter kaynağı gösterir. Sohbette etkin bir beceriyi `d` ile devre dışı bırakabilirsiniz.

## Proje becerisi yazın

Aşağıdaki örneği proje içinde `.agents/skills/release-check/SKILL.md` olarak kaydedin. Klasör adıyla `name` alanı eşleşmelidir. Buradaki `.agents` dizini, ajan YAML kataloğundan ayrıdır.

```text
---
name: release-check
description: Check a release note against the supplied changes.
---
1. List each claim in the draft.
2. Match each claim to a supplied change.
3. Return an edited note and list any unsupported claims.
```

Projede yeni bir sohbet başlatıp `/skills` içinde `release-check` becerisini bulun. İnceleyip etkinleştirin. “Değişiklik olarak CSV dışa aktarımı eklendi. Taslak metin ‘CSV dosyalarını iki kat hızlı dışa aktarın’ diyor.” mesajını gönderin. Dayanaksız hız iddiasının kaldırılıp kaldırılmadığını kontrol edin.

## Paylaşırken dikkat edin

Kişisel bir beceri `~/.agents/skills/release-check/SKILL.md` yolunda olabilir. Daha yakın bir proje tanımı öncelik kazanabilir. Seçili kaynağı kontrol edin. İçe aktarırken önerilen hedefi ve kopyalanacak dosyaları inceleyin. `SKILL.md` onayı diğer dosyaların veya betiklerin güvenilir olduğunu göstermez. Her komutu ayrıca inceleyin.

Keşif, adlandırma ve dosya yolu kuralları için [Beceriler ve dizine özgü kurallar](../../../reference/cli/skills.md) başvurusuna bakın.
