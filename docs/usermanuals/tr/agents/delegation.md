# Ajanlara görev verme

Bağımsız kontroller yanıtı iyileştirecekse görevi bölün. Örneğin bir uzman dayanaksız iddiaları, diğeri eksik değişiklikleri bulabilir. Adımların her seferinde aynı olması gerekiyorsa iş akışı kullanın.

## İki bağımsız inceleme isteyin

Araç destekleyen bir modelle etkileşimli sohbet açın. Önce `/settings delegation` içinde alt ajan sınırlarını ve [bütçeleri](../providers/costs.md) inceleyin. Her ajana dar kapsamlı bir görev verip beklenen sonucu belirtin.

> İki salt okunur uzmandan bu notu incelemesini iste. Bildiğimiz değişiklikler CSV dışa aktarımı ve filtrelerin korunması. Taslakta “Dışa aktarma hızlandı” yazıyor. Biri dayanaksız iddiaları, diğeri eksikleri listelesin. İki sonucu da bekle ve bulguları birleştir.

Ana model hangi araçları kullanacağına karar verir. Katalog kimliğiyle bir proje ajanını çağırabilir veya geçici bir uzman tanımlayabilir. Tekrar kullanacağınız rol için [proje ajanı oluşturun](agents.md). Mesajda görevin paylaştırıldığının yazması alt ajanların gerçekten çalıştığını kanıtlamaz.

## Çalışmayı doğrulayın

`/activity` açın veya çalışma gösterilirken boş yazı alanında aşağı oka basın. **Agents** sekmesinde bir alt ajan seçip Enter ile konuşmasını ve sonucunu inceleyin. Sunuluyorsa `r` ile yenileyin veya `s` ile çalışan ajanı durdurun. Görevi, dayanakları ve son durumu kontrol edin. Alt ajanın sorusu size ana sohbetten gelebilir.

Alt ajanlar izin verilen dosyaları okuyabilir, arama yapabilir ve Git'i inceleyebilir. Dosya düzenleyemez, komut çalıştıramaz, onay veremez, MCP veya web aracı kullanamazlar. Model çağrıları yine de veri gönderebilir ve ücret doğurabilir. Alt ajanlar ortak sınırlar içinde görev devredebilir. Sonuçlar ana modele otomatik iletilir.

## Oturuma döndüğünüzde

Önceki tamamlanmış işler `/activity` içinde sınırlı özetlerle gösterilebilir. Önceki süreçte çalışan alt ajanı kaldığı yerden sürdüremezsiniz. Yeni görev vermeden önce nelerin tamamlandığına bakın. [Görev devri başvurusunu](../../../reference/contracts/delegation-io.md) inceleyin.
