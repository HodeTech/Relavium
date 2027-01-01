# Ajanlara görev verme

Bağımsız kontroller yanıtı iyileştirecekse görevi bölün. Örneğin bir uzman dayanaksız iddiaları, diğeri eksik değişiklikleri bulabilir. Adımların her seferinde aynı olması gerekiyorsa iş akışı kullanın.

## İki bağımsız inceleme isteyin

Araç destekleyen bir modelle etkileşimli sohbet açın. Önce `/settings delegation` içinde alt ajan sınırlarını ve [bütçeleri](../providers/costs.md) inceleyin. Her ajana dar kapsamlı bir görev verip beklenen sonucu belirtin.

> Bu notu iki ayrı kişiye kontrol ettirmek için delegate_task kullan. Bilinenler CSV dışa aktarma ve filtrelerin korunması. Taslak “Dışa aktarma hızlandı.” Uzmanlardan biri dayanaksız iddiaları, diğeri eksikleri bulsun. İki raporu da bekle.

Ana model hangi araçları kullanacağına karar verir. Katalog kimliğiyle bir proje ajanını çağırabilir veya geçici bir uzman tanımlayabilir. Tekrar kullanacağınız rol için [proje ajanı oluşturun](build-an-agent.md). Mesajda görevin paylaştırıldığının yazması alt ajanların gerçekten çalıştığını kanıtlamaz.

## Çalışmayı doğrulayın

`/activity` açın veya çalışma görünürken boş giriş alanında aşağı oka basın. Sol ve sağ oklarla **Agents** ve **Workflows** arasında geçin. Bitenlerin sayısına başarısız işler de dahildir. Boşluk ile kapattığınız dallardaki alt ajanlar sayılmaya devam eder. Enter ile üst ajanı, görevi, modeli, biliniyorsa akıl yürütme düzeyini, konuşmayı ve sonucu inceleyin. `r` yeniler. Çalışan bir ajanda `s` durdurma incelemesini açar. İlk satırda yukarı ok sohbete döner.

Uzun bir sohbette eski bir raporun satırı hâlâ görünse bile içeriğine erişemeyebilirsiniz. Raporu erişilebilirken inceleyin.

Alt ajanlar izin verilen dosyaları ve Git’i inceleyebilir, yerel arama yapabilir ve ortak sınırlar içinde görev verebilir. Dosya düzenleyemez, komut çalıştıramaz, onay veremez, MCP veya Web kullanamazlar. Soruları sohbete gelebilir. İşin bitmesi ve sonucun iletilmesi ayrı aşamalardır. İletim durakladıysa veya belirsizse yeni iş istemeden önce Activity’yi ve sağlayıcıdaki kullanımı kontrol edin.

## Doğrudan bir ajan başlatın ve izleyin

Üst ajan boştayken ekleri kaldırın ve `/spawn <agent> <task>` komutunu kullanın. Katalogdaki ajan kimliğini yazın. Örneğin `/spawn reader Sürüm notlarını karşılaştır`. Onaylamadan önce alıcıyı, araçları, maliyeti ve görevi kontrol edin. Sonuç üst ajanın modeline iletilebilir.

`/tell <worker> <message>` komutuna doğrudan görevlendirdiğiniz etkin ajanın tam kimliğini yazın. Sıradaki talimatın süresi beş dakika sonra dolabilir. İletimi Activity üzerinden kontrol edin. Bir soruyu yanıtlamak için soru kartını kullanın.

Activity içinde **Agents** → **Actions** → **Wait for … direct workers** ile bu sayfadaki ajanları 30 saniyeye kadar izleyebilirsiniz. Çalışma sürerken sohbete dönebilirsiniz.

## Çalışırken bir farkı inceleyin

İki sohbet ekranında da taslağınız dururken Activity’yi açmak için Ctrl+Down tuşlarına basın. Bekleyen soruyu yanıtlamak için sohbete dönün. Başka bir pencere odaktaysa önce onu kapatın. Terminal kısayolu kendisi kullanıyorsa iki tur arasında `/activity` yazın.

Çalışan denetimleri açıksa **Agents** → **Compare supplied values** yolunu izleyin. Aşağıdaki iki satırı yapıştırıp Enter’a basın.

```text
api latency v1 ms 40 43
api retries v1 count 2 2
```

Gecikme değerleri farklı, yeniden deneme sayıları eşit. Bu yerel kontrol yalnızca verdiğiniz tabloyu kullanır. Projenizi okumaz ve satırları sohbete eklemez. Çalışan istemeden önce `/settings delegation` ayarlarını kontrol edin. Varsayılan ayar aynı görev ağacındaki etkin ajan sayısını 20 ile sınırlar. Proje bunu düşürebilir. Bu sınır 20 ajanın birlikte tamamlanacağını garanti etmez. Home üzerinde DeepSeek Flash ile yapılan 20 ajanlı bir denemede ilerleme durdu. Küçük bir grupla başlayın, ilerlemeyi ve maliyeti kontrol edip sonraki grubun büyüklüğünü sağlayıcıya göre seçin.

Ek okuyucular, modelin son kontrolü ve **Release review** ayrı pilot erişimi gerektirir. Varsayılan olarak kapalıdır. Sürüm incelemesinde her karşılaştırma için beş değer okunur. Farkı ayrıca bağımsız bir okuyucu denetler. Kullanılabilir kapasiteyi, hedefi, harcama sınırını ve gerekli kararları başlamadan önce görebilirsiniz. Tüm sayfaları okuyun. Koşulları kabul ediyorsanız Enter’a, ardından Ctrl+Y’ye basın.

- **Pause new readers** yeni görevleri bekletir. Etkin okuyucular harcama yapabilir. Harcamayı da duraklatırsanız henüz gönderilmeyen istekler bekler. Önceki istekler ücret doğurabilir. Duraklatmak süreyi uzatmaz.
- Başlangıç ekranında isteğe bağlı testler varsa toplam tutara iki ek okuyucu için ayrılan pay da dahildir. Yerel kayıt olmadan **Release review** seçeneğini kullanın. Seçim bitmeden yeni okuyucuları duraklatın ve **Add tests and a blind review** seçeneğini açın. Etkin okuyucular işlerini tamamlayınca beş güncel değeri, maliyeti ve devam etmek için kalan süreyi inceleyin. Ek okumaları onaylayın veya kapsamı korumak için Esc’ye basın. Her iki okuyucu da aynı ölçümleri alır. Önceki görüşler paylaşılmaz. Hazır olduğunuzda **Resume starts** ile yeni okumaları başlatın.
- Tek bölümü sürdürmeden veya durdurmadan önce bölüm numarasını kontrol edin. Pencereyi kapatınca iş devam eder. Kalan işi iptal etmek için durdurma seçeneğini onaylayın. Bu sırada iş bittiyse güncel sonucu inceleyin.
- Yeniden okumaya onay vermeden önce eksik değeri ve maliyeti kontrol edin. Kısmi sonuçta listelenen eksikler açık kalır. Doğrulanan fark yalnızca incelenen sürüm için geçerlidir. [Sorun giderme](../reference/troubleshooting.md) adımlarına bakın.

## Görevi kimin alabileceğini seçin

Geçici ajan normalde ana bağlantıyı kullanır. Kayıtlı ajanın kendi modeli olabilir. Sohbet boştayken Activity’de **Model permissions** veya `/settings delegation` açın. Kullanım amacınıza uygun **Review models** satırını seçin. Hesabı, görevi ve yetenekleri kontrol edin. `/` tuşuna basın, arama metnini yazın ve aramayı bitirmek için Enter’a basın. Boşluk ile seçim yapın ve Tab ile kapsamı belirleyin. **Names and capabilities only** kimlikleri, sınırları ve fiyatları paylaşabilir. Yeni görev izni vermez. Sunulduğunda `e` ile akıl yürütme düzeyini seçin. Enter’a basıp yön tuşlarıyla tüm sayfaları okuyun. Ctrl+Y izin verir, Ctrl+N iptal eder. Önceki izinleri ayrıca inceleyin. İzni geri çekmek işi durdurabilir veya sonucu alıkoyabilir. Gönderilen verileri veya oluşan ücretleri geri alamaz.

**Requested effort unavailable** uyarısını görürseniz uyumlu bir model seçin. Belirli bir akıl yürütme düzeyi gerekmiyorsa ajandan bu filtreyi kaldırıp tekrar aramasını isteyin. Arama, verdiğiniz izinleri değiştirmez.

## Aynı ajanla devam edin veya bağımsız görüş alın

Aynı sohbet boştayken doğrudan görevlendirdiğiniz ve işi biten ajanı açın. **Continue with this agent** önceki bağlamı kullanabilir. **Start independently** yeni görevi önceki değerlendirmeyi görmeyen bir ajana verir. **New agent with handoff** inceleyeceğiniz alıntıyı da aktarır. Alıcıyı kontrol edip **Prepare draft** seçin. Talimatınızı ekleyip kendiniz gönderin. **Forget context** devam olanağını sonlandırır. Geçmiş ve ücretler korunur.

Yalnızca raporu iletmek için varsa **Use result in next message** seçin. **Attach** öncesinde kısaltmaları ve hedefi inceleyin. Ctrl+O son eklenen raporu kaldırır. Göndermek için kendi talimatınızı da yazın. İş akışı dalları için [dinamik iş akışlarına](../workflows/parallel.md) bakın.

## Oturuma döndüğünüzde

Önceki tamamlanmış işler `/activity` içinde sınırlı özetlerle gösterilebilir. Önceki süreçte çalışan alt ajanı kaldığı yerden sürdüremezsiniz. Yeni görev vermeden önce nelerin tamamlandığına bakın. [Görev devri başvurusunu](../../../reference/contracts/delegation-io.md) inceleyin.

## Etkinlik özetlerini kaldırın veya geri yükleyin

Sohbete döndüğünüzde `/activity` içinde eski kaydın üzerine gelin. **History #** değerini ve görünüyorsa UTC başlangıç saatini not edin. Aynı klasörde Home’a dönüp `/settings maintenance` → **Agent & inline runs** açın. Bu bilgileri ve kaydın bağlı olduğu sohbeti kontrol edin. **Unverified** yazıyorsa neden kaldırılamadığını görmek için kaydın üzerine gelin. Tek kayıt için Enter’a, birden fazla kayıt seçmek için Boşluk’a, sayfa ve klasör işlemleri için `a` tuşuna basın. İnceleme ekranında tüm sayfaları okuyup Enter’a ve ardından Ctrl+Y’ye basın. Esc ile geri dönebilirsiniz. Geri yüklemek için sonuç ekranında `d` veya listede `a` → **Open Deleted summaries** seçin.

Yalnızca geçmiş etkinlik görünümü değişir. Her sohbet için iki listedeki en yeni 32 özet tutulur. Eskiler zamanla silinebilir. İlgili [sohbet](../chat/sessions.md) silinmiş veya arşivlenmişse önce onu geri yükleyin. Özeti geri yüklemek mesaj göndermez ve iş başlatmaz. Ajanla yaptığınız kayıtlı bir sohbeti kaldırmak için **Chat history**, [ayrı bir iş akışı çalıştırmasını](../workflows/runs.md) geçmişten kaldırmak için **Workflow runs** kullanın.
