# İzinler ve geri alma

Sohbette `/mode` ile ajanın nasıl hareket edeceğini seçin. Home'daki seçim başlangıç modunu belirler. Deneme klasöründe Ask ile başlayın. Geçerli izinler ajana, projeye, çalışma ortamına ve bağlantıya da bağlıdır.

## Mod seçin

- **Plan** inceleme ve planlamaya izin verir. Dosya değişiklikleri ve komutlar engellenir. Uygun yerleşik web istekleri için yine de onay sorulabilir.
- **Ask** geçerli bir izin kapsamında olmayan değişiklik ve komutlar için onay ister. Salt okunur araçlar düzenleme onayı olmadan çalışabilir.
- **Accept Edits** uygun düzenlemeleri kart göstermeden uygular. Komutlar onay kurallarına tabidir. Korumalı işlemler ayrıca inceleme gerektirebilir.
- **Auto** riskleri açıkça kabul etmenizi gerektirir. Sormadan komut çalıştırabilir ve geri alınamayacak değişiklikler yapabilir. Zorunlu duraklamalar ve ayrı web veya MCP kuralları geçerlidir. Açmadan önce `/settings safeguards` bölümüne bakın.

Proje dizini tek başına işletim sistemi yalıtımı sağlamaz. Bir program hesabınızla dosya okuyabilir veya ağa çıkabilir. `/permissions` içinde yalıtım durumuna bakın. İsteğe bağlı değerlendirici belirli komutları onaylayabilir ve kendi modeline veri gönderebilir.

## Onay kartını okuyun

1. Aracı, hedefi, çalışma dizinini ve argümanların veya dosya farkının tamamını kontrol edin. Sunuluyorsa `v` ile açın. Onay kilitliyse incelemeyi tamamlayın. Tam görünümde Esc geri döner.
2. Gösterilen izni vermek için Ctrl+Y, reddetmek için Ctrl+N, sunulduğunda gerekçe yazmak için Ctrl+R kullanın. Ctrl+G ardından Enter izni oturum boyunca genişletebilir. Önce kapsamını okuyun.
3. Araç sonucunu `/details` ile inceleyin. `ask_user` bilgi isteyen bir sorudur. Yanıtınız araca yetki vermez.
4. Oturum iznini geri çekmek için `/permissions` içinde seçip `d` ve Enter'a basın. Gösteriliyorsa `r` ile son kararlara bakın. Eski `relavium permissions` kayıtları yeni izinleri etkilemez.

## Bir değişikliği geri alın

Boşta olan sohbette `/undo` yazın. Geri alınacak ilk turu seçip dosyaları inceleyin. İşlem sonraki kapsanan değişiklikleri de içerir. Anlık görüntüden sonra değişen dosyalar korunabilir. Her dosya için sonucu okuyup çalışma kopyasını doğrulayın.

Geri alma, dosya araçlarıyla yapılan ve anlık görüntüsü saklanan değişiklikleri kapsar. Komutlar, uzak işlemler ve ücretler kapsam dışıdır. Ayrı yedekler tutun. [Komut izinlerine](../../../reference/cli/command-permissions.md) bakın.
