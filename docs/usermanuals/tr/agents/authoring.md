# Sohbeti iş akışına dönüştürme

Önce neyi saklayacağınıza karar verin. Dışa aktarma konuşmayı başlangıç taslağına dönüştürür. Açıklamadan oluşturma yeni bir tanım üretir. Hazır bir yapıdan başlamak isterseniz kitaplıktaki şablonları kullanın.

## Başarılı sohbeti dışa aktarın

1. [Örnek sohbette](../chat/chat.md) iki değişiklikten bir sürüm notu hazırlatın. Geçerli oturumu ve yazdıklarınızı kontrol edin. Bu işlemden önce konuşmaya eklediğiniz özel bilgileri düşünün.
2. Yanıt tamamlandığında `/export` yazın. Önerilen yolu okuyun. Yeni bir dosya mı oluşturulacak, aynı oturumdan önceki dışa aktarımın üzerine mi yazılacak? Elle yaptığınız düzenlemeleri korumak için gerekirse Esc ile çıkıp önce yedek alın.
3. Kaydetmek istiyorsanız Ctrl+Y ile onaylayın. Sonuçtaki dosya yolunu not edin. Enter veya Esc ile kapatın. `.relavium/workflows/` altındaki dosyayı inceleyin.
4. Home’da başlattığınız sohbette `/exit` ile Home’a dönün. `/workflows` içinde oluşan kaydı seçip Enter ile düğümlere bakın. Denemeye hazır olduğunuzda `r` ile çalıştırma formunu açın.

Taslak konuşma metnini ve araç geçmişine ilişkin yapısal bilgileri içerir. Paylaşmadan önce özel içeriği kaldırın, tek seferlik değerleri girdiye dönüştürün, ajan başvurularını ve her istemin tek başına anlaşılabildiğini kontrol edin. Konuşmada bulunan bazı bilgiler yeni çalıştırmada bulunmayabilir. Farklı bir örnekle deneyin.

Sohbet onayları sohbette kalır. Dışa aktardığınız dosyayı çalıştırmadan önce YAML içinde her ajanın sağlayıcısını ve modelini kontrol edin. İçe aktardığınız bir sağlayıcıyı kontrol etmek için gerçek sağlayıcı kimliğiyle `relavium provider explain <provider>` komutunu çalıştırın. Bağlantı taslaksa veya etkin değilse iş akışları için onaylı ve etkin bir model seçin. Erişim izinlerini ayrıca inceleyin.

İlk kayıtlı görev veya daha önce onayladığınız dışa aktarım iş akışının kimliğini belirler. Onaylanan yazma başarısız olsa da kimlik korunur. Sohbet adını değiştirmek dosyanın adını değiştirmez. İlk adı göstermek sakıncalıysa veya hedef çakışıyorsa aşağıdaki ayrı çıktı yoluyla özel bir kopyayı inceleyin.

## Açıklamadan taslak oluşturun

Hazır örnek veya sihirbaz seçmek için `/create` açın. Yapılandırılmış modelle iş akışı tarif etmek için `/author` kullanın. Gereksinimlerin tamamını açıklamaya ekleyin. Özel taslak isteğine önceki sohbetiniz veya depo içeriği otomatik olarak eklenmez.

> Kısa bir değişiklik listesi alıp müşteriler için iki cümle üreten iş akışı oluştur. Yalnızca verilen metni kullan. Araç kullanma veya dosyaya yazma.

Önerilen girdileri, modelleri, araçları, hedefleri ve çıktıları inceleyin. Örnekle test sunuluyorsa özel bilgi içermeyen metin kullanın. Proje tanımını hedefi doğruladıktan sonra kaydedin. Çalıştırmayı ayrıca onaylayın. Desteklenen salt okunur bir iş akışı sohbet turu içinde de çalışabilir ve sonuçları modele iletilebilir. `/activity` ile tur içinde çalışan işleri kayıtlı çalıştırmalardan ayırt edin.

## İş akışını yeni girdilerle deneyin

`/settings delegation` içinde **Workflow examples**, **Rehearse workflow examples** ve **Compare workflow runs** seçeneklerini açın. Üçü de başlangıçta kapalıdır. `/create` ekranını yeniden açıp **Review and rehearse a workflow** seçeneğini seçin. Bu örnekte herkese açık örnek veriler kullanılır ve model gerekmez.

1. **Compare three pairs of supplied counts** seçeneğini seçin. İş akışına kısa ve benzersiz bir kimlik verin. Girdileri, grafiği, YAML’ı ve örnekleri inceleyin. A’da 5 ile 5, B’de 21 ile 12, C’de 0 ile 0 karşılaştırılır. Yalnızca B farklıdır.
2. **Rehearse all examples** seçeneğini onaylayın. Deneme geçici ortamda, canlandırılan kararlarla yapılır. Model veya araç çağrısı yapılmaz. `omit-cl` örneğinde eksik girdi başlatmayı engellemelidir. `baseline` ile `change-bl` örneklerini karşılaştırın. B artık eşit olmalıdır.
3. **Save workflow** için yolu ve içeriği kontrol edin. Örnekleri saklamak için **Save examples** seçeneğini ayrıca onaylayın. İkinci kayıt başarısız olursa ilk dosya yerinde kalır. Bir düzenlemeden sonra **Review a workflow with saved examples** ile tekrar deneyin.
4. Gerçek çalıştırma için [Home’a](../workflows/runs.md) dönün. `al`, `ar`, `bl`, `br`, `cl` ve `cr` için yeni sayılar girin. Çalıştırma sırasında iş akışı ve verdiğiniz girdiler okunur. Örnek dosyası kullanılmaz. Gerçek modeller veya araçlar kullanan bir iş akışı ücret doğurabilir ya da dosyaları değiştirebilir.

Aynı projede farklı bir iş akışı kimliğiyle ilk üç adımı tekrarlayın. İkinci `.relavium.cases.json` dosyasında yalnızca ilk çiftin `independent` değerini `true` yerine `false` yapın. İlk iş akışını kayıtlı örnekleriyle açın ve tüm örnekleri deneyin. **Compare another saved workflow** seçeneğini açın, ikinci kimliği girin, ikinci iş akışını inceleyin ve tüm örneklerin provasını onaylayın. İki tarafta da `baseline` örneğini seçin. Sayılar ve grafik aynı kalsa bile A için bağımsız okuma koşulunun değişmesi karşılaştırmanın amacını değiştirir. `al`, `ar`, `combine`, `check` ve `answer` adımlarını inceleyin. Önceki sonuç farkın giderildiğini kanıtlamaz. Kapsam güvenle daraltılamıyorsa tüm adımları inceleyin. Yeni bir deneme yine bütün grafiği çalıştırır.

Karar içeren bir iş akışı için **Require two independent approvals** seçeneğini seçin. Bir ret kararını deneyip sonucu inceleyin. Gerçek çalıştırmada iki karar da ayrıca gerekir. **Compare two finished project runs** ekranında geçmişteki tam kimliklerle uygun yerel çalıştırmaların kayıtlı değişikliklerini inceleyin. Yalnızca adımlardaki değişikliğe bakarak buna hangi girdinin yol açtığını belirleyemezsiniz.

Tamamlanan pilot inceleme daha dar kapsamlı bir iş akışı öneriyorsa dışarıda kalacakları kontrol edin. Üç yeni çiftle başlarsanız karşılaştırma sorusu korunur. Önceki kanıtlar, bağımsız okuyucular ve onaylar aktarılmaz.

## Sohbette iş akışı adlarını paylaşın

Sohbette `/workflows` açıp `s` tuşuna basın. Başlangıçta paylaşım listesi boştur. Enter ad seçer veya seçimi kaldırır (en fazla 32 ad), `x` listeyi temizler, `r` incelemeyi açar. Tüm sayfaları okuyun, ardından Enter ve Ctrl+Y ile onaylayın. Bir adı kaldırmak sonraki listeleri etkiler. Kayıtlı iş akışını başlatmak için ayrıca inceleme gerekir.

Kaydetme önerisinde **Allow once** öncesinde `v` ile YAML’ı açıp tüm sayfaları okuyun. Auto’da bile mevcut dosyanın üzerine yazılamaz. Plan kaydetmeyi engeller. Sohbet içindeki salt okunur iş akışı ayrı bir başlatma kartı olmadan çalışabilir. Ücret doğurabilir ve proje dosyası ya da sürdürülebilir bir çalıştırma oluşturmaz. Kısmi sonuçları `/activity` içinde **Workflows** altında inceleyin.

## Şablon kullanın

`/library` ile yerleşik, kişisel ve geçici tanımlara bakın. Yerleşik şablon seçilince özel bir kopya hazırlanır. **Keep a copy in library** ayrıca onay gerektirir. Kayıtlı proje öğeleri için Home'da `/workflows` veya `/agents` kullanın. [Taslak yönetimine](../../../reference/cli/artifact-custody.md) ve [iş akışı örneklerine](../workflows/workflows.md) bakın.

## Kabuk komutlarıyla

Kayıtlı bir oturumu ayrı dosyaya çıkarmak için `SESSION_ID` yerine tam kimliği yazın.

```bash
relavium chat list
relavium chat export SESSION_ID --out ./draft.relavium.yaml
```
