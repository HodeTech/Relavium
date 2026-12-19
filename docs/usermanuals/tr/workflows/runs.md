# Çalıştırmaları izleme ve kurtarma

Home’da `/workflows` açın. İş akışını seçip Enter ile girdileri ve düğümleri inceleyin. `r` ile başlatma formunu açın veya `p` ile akışı sabitleyin. Home’daki `/run` ile de seçim yapabilirsiniz. Ctrl+Y ile başlatmadan önce girdileri, dosya kapsamını ve izinleri inceleyin.

## Adımları takip edin

Etkin çalıştırma satırı görünüyorsa Enter ile ilerlemeyi açın. Home içindeki sohbette `/activity` konuşmayla ilişkili işleri gösterir. Sonucu incelemek için **Workflows** seçin. Tamamlanan çalıştırmanın sonuç durumu ve çıktısı olmalıdır. Model metninin akması tek başına tamamlandığını göstermez.

Esc canlı çalıştırma görünümünden çıkar ve iş sürer. İki saniye içinde iki kez Ctrl+C güvenli bir noktada durmayı ister. Karar ekranı açıldığında [onay adımlarını](approvals.md) izleyin.

## Geçmiş bir çalıştırmayı bulun

Çalıştırma günlükleri verilerinizi içerebilir. Bu günlükleri gizli tutun. Teknik ayrıntı paylaşmak için [ayrı bir destek raporu hazırlayıp inceleyin](../reference/diagnose-mode.md).

Home’daki `/workflows` penceresinde `h` ile **History** bölümünü açın. Sağ ve sol oklarla **Active** ve **History** arasında geçin. `f` geçmiş filtresini değiştirir, `a` diğer projeleri de gösterir. Enter ile kaydı açın. Düğüm durumlarını, süreyi, maliyeti ve olayları karşılaştırın. **Nodes** altından bir düğümü seçip Enter ile denemeleri, araç çağrılarını ve çıktıyı inceleyin. İlk başarısız düğümü bulmak için `n` tuşuna basın. Esc bir adım geri gider.

Sizden girdi bekleniyorsa Home’a dönüp aşağı oka basın. Asıl projede **Attention required** bölümünden ilgili satırı seçin. [İnsan onayı](approvals.md) veya [bütçe kararı](../providers/costs.md) ile ilerleyin.

## Çalıştırmaları kaldırın veya geri yükleyin

Projenin klasöründe Home’dan `/settings maintenance` → **Workflow runs** açın. Kısa çalıştırma kimliğini ve UTC başlangıç saatini History ile karşılaştırın. Başlangıcı aynı olan kimlikleri ayırt etmek için her satırın üzerine gelip tam kimliği kontrol edin. Tek kayıt için Enter’a basın. Birden fazla kayıt için Boşluk ile seçin. `n` daha eski, `b` daha yeni kayıtları gösterir. Sayfayı veya klasördeki uygun kayıtları seçmek için `a` tuşuna basın. İnceleme ekranında tüm sayfaları okuyun. Enter’a ve ardından Ctrl+Y’ye basın. Esc ile geri dönebilirsiniz.

Kayıt ve sabitlemesi gizlenir. Çıktılar ve maliyetler diskte kalır. Geri yüklemek için sonuç ekranında `d` veya listede `a` → **Open Deleted workflow runs** seçin ve aynı inceleme adımlarını izleyin. İş akışı yeniden başlamaz. Devam eden, bekleyen veya maliyeti kesinleşmeyen kayıtlar korunur. Maliyet kontrolü toplu işlemi durdurduysa hiçbir kayıt taşınmaz. Gösterilen referansları kontrol edip kalan seçimi yeniden inceleyin. `r` ile yenileyin. Sohbet içindeki [ajan ve iş akışı özetlerini](../agents/delegation.md) ayrı yönetin.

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
