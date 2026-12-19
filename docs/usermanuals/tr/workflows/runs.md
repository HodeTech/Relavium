# Çalıştırmaları izleme ve kurtarma

Home’da `/workflows` açın. İş akışını seçip Enter ile girdileri ve düğümleri inceleyin. `r` ile başlatma formunu açın veya `p` ile akışı sabitleyin. Home’daki `/run` ile de seçim yapabilirsiniz. Ctrl+Y ile başlatmadan önce girdileri, dosya kapsamını ve izinleri inceleyin.

## Adımları takip edin

Etkin çalıştırma satırı görünüyorsa Enter ile ilerlemeyi açın. Home içindeki sohbette `/activity` konuşmayla ilişkili işleri gösterir. Sonucu incelemek için **Workflows** seçin. Tamamlanan çalıştırmanın sonuç durumu ve çıktısı olmalıdır. Model metninin akması tek başına tamamlandığını göstermez.

Esc canlı çalıştırma görünümünden çıkar ve iş sürer. İki saniye içinde iki kez Ctrl+C güvenli bir noktada durmayı ister. Karar ekranı açıldığında [onay adımlarını](approvals.md) izleyin.

## Geçmiş bir çalıştırmayı bulun

Çalıştırma günlükleri verilerinizi içerebilir. Bu günlükleri gizli tutun. Teknik ayrıntı paylaşmak için [ayrı bir destek raporu hazırlayıp inceleyin](../reference/diagnose-mode.md).

Home’daki `/workflows` penceresinde `h` ile **History** bölümünü açın. Sağ ve sol oklarla **Active** ve **History** arasında geçin. `f` geçmiş filtresini değiştirir, `a` diğer projeleri de gösterir. Enter ile kaydı açın. Düğüm durumlarını, süreyi, maliyeti ve olayları karşılaştırın. **Nodes** altından bir düğümü seçip Enter ile denemeleri, araç çağrılarını ve çıktıyı inceleyin. İlk başarısız düğümü bulmak için `n` tuşuna basın. Esc bir adım geri gider.

Sizden girdi bekleniyorsa Home’a dönüp aşağı oka basın. Asıl projede **Attention required** bölümünden ilgili satırı seçin. [İnsan onayı](approvals.md) veya [bütçe kararı](../providers/costs.md) ile ilerleyin.

## Yeniden denemeye karar verin

İlk hatayı okuyup dosya değişikliklerini ve uzak işlemleri kontrol edin. Sonucu belirsiz bir araç, bekleyen medya işi veya doğrulanmamış maliyet, işlemin gerçekleşmiş olabileceğini gösterir. Önce hedefi veya asıl hesabı kontrol edin. Yeni çalıştırma etkileri tekrarlayabilir. Onay kararı, YAML sonradan düzenlenmiş olsa bile kayıtlı işi sürdürür.

## Kabuk komutlarıyla

`RUN_ID` yerine tam kimliği yazın. Son komut etkin bir işi izler. Kimlik vermeden `relavium status` çalıştırırsanız etkin ve duraklatılmış işleri görürsünüz.

```bash
relavium list --runs
relavium status RUN_ID
relavium logs RUN_ID --failed
relavium logs RUN_ID --follow
```

[Çalıştırma denetimlerine](../../../reference/cli/home.md) ve [sorun giderme](../reference/troubleshooting.md) bölümüne bakın.
