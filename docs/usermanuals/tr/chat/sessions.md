# Sohbeti sürdürme ve yönetme

Oturum kimliği konuşmayı, çalıştırma kimliği bir iş akışının yürütülmesini belirtir. Bu komutlar için oturum kimliğini, [günlükler için çalıştırma kimliğini](../workflows/runs.md) kullanın.

## Önceki konuşmaya dönün

Home'da `/resume` açın, başlığa göre arayıp yön tuşları ve Enter ile seçin. Tab diğer dizinleri de gösterir. Başka bir dizine ait oturum için Home'u o dizinde açın.

Devam etmeden önce geri yüklenen mesajları, ajanı ve bağlantıyı inceleyin. Yarım kalan turdan bir kesinti işareti kalabilir. İşi tekrarlatmadan önce dosyaları veya dış hizmetleri kontrol edin. `/activity` içindeki önceki alt ajan özetlerini açmak ajanları yeniden başlatmaz.

## Yeni mesaja yer açın

- `/context` ile bağlamı ve talimatları inceleyin. Uzun konuşmalarda geçerli modelin bağlam penceresini kontrol edin.
- `/compact` önceki bağlamı bir modele özetletir. Ücret doğurabilir ve bazı ayrıntılar atlanabilir. Sonrasında kesin kabul ölçütlerini tekrar belirtin.
- `/trim 12` model çağırmadan bağlamı son mesajlarla sınırlar. Kullanıcı mesajından başlamak için fazladan bir mesaj korunabilir.
- `/clear` yeni bir sohbet açar. Eski konuşmaya geçmişten ulaşabilirsiniz. Bu işlemler hassas bilgileri silmek için uygun değildir.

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
