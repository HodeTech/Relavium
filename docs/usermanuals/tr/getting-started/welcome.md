# Relavium ile tanışın

Terminalde `relavium` yazıp [Home’dan](home.md) sohbet başlatabilir, bir ajana belirli bir görev verebilir veya YAML dosyasındaki iş akışını farklı girdilerle tekrar çalıştırabilirsiniz. İş akışı motoru bilgisayarınızda çalışır. İlk örnek için hesap ya da API anahtarı gerekmez.

## Ne yapmak istiyorsunuz?

- [İlk iş akışınızı çalıştırın](first-run.md) — Model veya API anahtarı olmadan Home’daki hazır örneği deneyin.
- [Sohbet başlatın](../chat/chat.md) — Bir sağlayıcı bağlayıp doğrulanabilir iki bilgiden sürüm notu yazdırın.
- [Ajan oluşturun](../agents/build-an-agent.md) — Tekrar kullanacağınız bir editöre görev verin ve kayıtlı yanıtla test edin.
- [Onay için duraklatın](../workflows/approvals.md) — İş akışına bir insan kararı ekleyin ve Home’dan devam edin.

## Başlamadan önce

Bu kılavuz 2026-12-19 tarihli geliştirme sürümünü anlatır. [Kurulu sürümü](installation.md) kontrol edin. Bir özellik yoksa [kaynak koddan derleyerek](source.md) deneyebilirsiniz.

[Sitedeki deneme alanı](../../../../site/index.html#playground) önceden yazılmış yanıtlar gösterir. İndirdiğiniz YAML, uyarlayabileceğiniz bir örnektir. Gerçek bir çalıştırma için uygun model ve araçlar gerekir. Masaüstü, VS Code ve Faz 2 kapsamındaki bulut ya da yönetilen çalıştırma seçenekleri bu CLI sürümlerinde bulunmaz.

## Parçalar nasıl bir araya gelir?

**Model** yanıt üretir. **Sağlayıcı** model isteğini işler. **Ajan**, modeli, talimatları ve izin verilen araçları birleştirir. **Oturum** bu ajanla yaptığınız konuşmayı tutar. **İş akışı** veri dönüştürme, ajana sorma veya karar bekleme gibi adımları birbirine bağlar. Her **çalıştırmanın** kendine özgü girdileri, geçmişi ve kimliği vardır.

Tek seferlik bir soru için sohbeti kullanın. Aynı soru farklı verilerle tekrarlanıyorsa iş akışında girdileri ve beklenen sonucu tanımlayın. Sabit bir hesaplama için tek bir dönüştürme adımı yeterli olabilir.

## Gerçek verilerle çalışmadan önce

Uzak sağlayıcı talimatları, mesajları ve araç sonuçlarını alabilir. Yerel geçmişin veritabanı şifrelenmez. Herkese açık örnek verilerle başlayın. Özel bir projede çalışmadan önce [Gizlilik ve depolama](../reference/privacy.md) bölümünü okuyun. Teknik terimler için [proje sözlüğüne](../../../glossary.md) bakın.
