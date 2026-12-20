# İzinler ve geri alma

Sohbette `/mode` ile ajanın nasıl hareket edeceğini seçin. Home'daki seçim başlangıç modunu belirler. Deneme klasöründe Ask ile başlayın. Geçerli izinler ajana, projeye, çalışma ortamına ve bağlantıya da bağlıdır.

## Mod seçin

- **Plan** inceleme ve planlamaya izin verir. Dosya değişiklikleri ve komutlar engellenir. Uygun yerleşik web istekleri için yine de onay sorulabilir.
- **Ask** geçerli bir izin kapsamında olmayan değişiklik ve komutlar için onay ister. Salt okunur araçlar düzenleme onayı olmadan çalışabilir.
- **Accept Edits** uygun düzenlemeleri kart göstermeden uygular. Komutlar onay kurallarına tabidir. Korumalı işlemler ayrıca inceleme gerektirebilir.
- **Auto** riskleri açıkça kabul etmenizi gerektirir. Sormadan komut çalıştırabilir ve geri alınamayacak değişiklikler yapabilir. Zorunlu duraklamalar ve ayrı web veya MCP kuralları geçerlidir. Açmadan önce `/settings safeguards` bölümüne bakın.

Proje dizini tek başına işletim sistemi yalıtımı sağlamaz. Bir program hesabınızla dosya okuyabilir veya ağa çıkabilir. `/permissions` içinde yalıtım durumuna bakın. İsteğe bağlı değerlendirici belirli komutları onaylayabilir ve kendi modeline veri gönderebilir.

Mesajlar arasında `/mode` veya Shift+Tab kullanın. Başlangıç modunu kaydetmek için sunulduğunda `s` tuşuna basın. Hem doğrudan komut hem de eşdeğer bir MCP aracı varsa ve bir yol belirtmediyseniz yerleşik sohbet genellikle komutu tercih eder. Her işlem kendi iznini gerektirir. Ret, hata veya belirsiz sonuç iki yolu da duraklatabilir. Yeni talimat vermeden önce hedefi kontrol edin.

## Onay kartını okuyun

1. Aracı, hedefi ve değişikliğin tamamını okuyun. Tam ekranda PgUp ve PgDn kartın arkasındaki sohbeti kaydırır. End son mesaja döner. Sohbeti kaydırmak onay kilidini açmaz. Sunulduğunda `v` ile tüm sayfaları inceleyin ve Esc ile geri dönün. Kilidin kalkmasını bekleyin.
2. Gösterilen izni vermek için Ctrl+Y, reddetmek için Ctrl+N, sunulduğunda gerekçe yazmak için Ctrl+R kullanın. Ctrl+G ardından Enter izni oturum boyunca genişletebilir. Önce kapsamını okuyun.
3. Araç sonucunu `/details` ile inceleyin. `ask_user` bilgi isteyen bir sorudur. Yanıtınız araca yetki vermez.
4. `/permissions` içinde **Commands and tools** seçin, izni açıp tüm sayfaları okuyun. Uzun komutlarda geri çekme ekranı komutun başını, sonunu ve gösterilmeyen karakter sayısını belirtir. Yalnızca seçtiğiniz izin geri çekilir. Geri çekmek için `d` veya Delete tuşuna basın, bekleyin ve Enter ile onaylayın. Son kararlar için `r` kullanın. Eski `relavium permissions` kayıtları yeni onay sağlamaz.

Hedef yanlışsa Ctrl+N ile reddedin. Aynı çağrı o turda engellenir. Farklı bir yol, değişen içerik veya ayrı bir klasör isteği yeni bir kart açabilir. Önceki ret geçerlidir. Hedefi düzeltmek için yeni bir mesajda proje köküne göre tam yolu ters tırnak içinde yazın ve sonraki kartta kontrol edin. Yanıtı durdurmak ve kuyruğu bekletmek için mesaj alanında Ctrl+C tuşlarına basın.

## Bir değişikliği geri alın

Boştaki sohbette `/undo` açın. Dosya değişiklikleri kaydedilen turlar arasından geri almaya başlamak istediğiniz turu seçip Enter’a basın. Sonraki değişiklikler dahil tüm yolları görmek için planın her sayfasını okuyun. Tekrar Enter’a basıp onayı inceleyin. Geri almak için Ctrl+Y, dosyaları olduğu gibi bırakmak için Ctrl+N kullanın. Özellikle anlık görüntüden sonra değiştiği için korunan dosyaları diskte kontrol edin.

Geri alma, dosya araçlarıyla yapılan ve anlık görüntüsü saklanan değişiklikleri kapsar. Komutlar, uzak işlemler ve ücretler kapsam dışıdır. Ayrı yedekler tutun. [Komut izinlerine](../../../reference/cli/command-permissions.md) bakın.
