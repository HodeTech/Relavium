# Sohbet başlatma

[Sağlayıcı bağlayın](../providers/providers.md) ve [model seçin](../providers/models.md). Deneme klasöründe `relavium` açıp mesaj yazın.

## Sonucunu kontrol edebileceğiniz bir görev verin

Aşağıdaki mesajı deneyin. Mesaj hem dayanağı hem izin verilen işlemleri hem de beklediğiniz sonucu belirtir.

> İki cümlelik bir sürüm notu yaz. CSV dışa aktarımı ekledik ve artık sayfa yenilendiğinde filtreler korunuyor. Yalnızca bu iki bilgiyi kullan. Dosya açma ve komut çalıştırma.

İki değişikliğin de yer aldığını doğrulayın. Yanıtta dışa aktarmanın hızlandığı yazıyorsa bunu hangi bilginin desteklediğini sorun ve metni düzelttirin. Farklı yöntemleri daha sonra karşılaştırmak için [tekrar kullanılabilir bir ajan](../agents/build-an-agent.md) oluşturun.

## Dosyayla çalışın

1. Herkese açık kısa bir örneği mevcut klasöre `changes.txt` olarak kaydedin. Salt okunur başlamak için `/mode plan` kullanın.
2. Sözcük başında `@` yazın. Listeyi filtreleyip Enter veya Tab ile dosyayı seçin. `@changes.txt` işaretini mesajda bırakıp dosyanın hangi ifadeleri desteklediğini sorun.
3. Enter ile modele göndermeden önce seçimi kontrol edin. İşareti silerseniz ek kaldırılır. Tek başına bir dosya yolu yazmak modelin dosyayı okuduğunu göstermez.
4. Değişiklik yapmak için `/mode ask` seçip tek ve açık bir düzeltme isteyin. [Onay kartını](permissions.md) inceleyin ve sonucu diskte doğrulayın.

Etkileşimli sohbette baştaki `!` bir komut çalıştırma isteğidir. Örneğin Git deposunda `!git status` bir sonraki mesajınıza eklenecek bir çıktı hazırlayabilir. Göndermeden önce kontrol edin. Bu yolda kabuk boru hatları ve değişken açılımı kullanılamaz.

## Yanıt hazırlanırken

Tam ekranda yanıtın başını okumak için fare tekerleğiyle yukarı kaydırın veya Page Up tuşuna basın. Ajan yazmaya devam ederken okuduğunuz yer sabit kalır. Page Down ile ilerleyin. Yeniden otomatik takip için en alta kaydırın veya Ctrl+End tuşlarına basın. Ctrl+Home sizi sohbetin başına götürür. Satır içi görünümde önceki mesajlar için terminal geçmişini kullanın.

Yeni satır için Shift+Enter veya Ctrl+J kullanın. Giriş alanı etkinse takip mesajlarını sıraya alabilirsiniz. Bekleyen mesajlar tek bir yeni turda birlikte gönderilebilir. Yazı alanında Esc ile geçerli turu durdursanız da bekleyen mesajlar iletilebilir. Çıkmadan önce sırayı kontrol edin.

Yanıt sırasında Ctrl+C işlemi durdurur ve bekleyen mesajları askıya alır. İki saniye içinde iki kez basarsanız çıkış istersiniz. Sohbet boştayken gönderilmemiş içerik varsa silme ekranını okuyun. Yalnızca Ctrl+Y içeriği siler. Esc taslağı korur. Giriş boşken yukarı ok bekleyen en yeni mesajı geri alır. Ctrl+X ardından `q` ile kuyruğu açın. `d` ile kaldırmadan önce seçili mesajı okuyun. Sohbet boştayken boş girişte Enter bekleyen grubu gönderebilir. Taslaklar ve kuyruk geçicidir.

## Yanıt özetini ve notları okuyun

`read_file ✓ completed → docs/rehber.md` satırı, ajanın hangi dosyayı okuduğunu gösterir. Olağan işlemlerde araç adı ve dosya yolu gri görünür. Renkler kapalıyken de işlem durumunu yazıyla görebilirsiniz. Bir çağrıyı incelemek için `/details` komutunu açın.

Yanıtın altındaki soluk satırda kullanımı ve süreyi görebilirsiniz. **0 tools**, bu yanıt için kaydedilmiş bir araç çağrısı olmadığını belirtir. Sohbet dökümünde aynı bilgi **No tool calls** olarak görünür. Bir araç isteği canlı listede görünmeden reddedildiyse yanıt özetinde ret sayısını görürsünüz. Model bir dosyayı değiştirdiğini veya görev verdiğini söylüyorsa dosyayı, `/details` veya `/activity` kayıtlarını kontrol edin.

Tam ekranda kısa notlar tek satırda eksiksiz görünür. Uzun bir notu açmak için başlığına tıklayın. Kapatmak için tekrar tıklayın. Klavyeyle okumak için yanıt tamamlandığında `/details` komutunu açın, yukarı veya aşağı okla notu seçin ve `t` tuşuna basın. Esc ile sohbete dönün. Satır içi görünümde notların tamamı terminal geçmişinde kalır.

İş akışı isteklerini grup halinde açmak için `[+]`, kapatmak için `[-]` işaretine tıklayın. Kabul edilen bir istek hâlâ çalıştırılmayı bekliyor olabilir. Devam etmeden önce hataları ve sonucu belirsiz işlemleri inceleyin.

`/copy-last` son yanıtı kopyalamayı dener. Panoyu ve varsa kısaltma uyarısını kontrol edin. Kullanımı görmek için `/cost`, [taslağı koruyarak ad değiştirmek](sessions.md) için Ctrl+X ardından `r`, sohbetten çıkmak için `/exit` kullanın.

## Kabuk komutlarıyla

Bağımsız bir sohbet açmak için `relavium chat` çalıştırın. Çıktığınızda kabuğa dönersiniz.
