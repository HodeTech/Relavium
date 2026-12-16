# Ana ekranı kullanma

Çalışacağınız dizinde `relavium` yazın. Ana ekran (Home) için en az 80 sütun ve 24 satırlık bir terminal kullanın. Hem girdi hem çıktı etkileşimli olmalıdır. CI ortamında, `--json` ile veya boru hattında açık bir [kabuk komutu](../reference/commands.md) kullanın.

## Ekranı tanıyın

Mesaj göndermeden önce durum satırından çalışma dizinini, sağlayıcıyı, modeli ve modu kontrol edin. Kurulum açılırsa sohbet için [sağlayıcı](../providers/providers.md) seçin. Anahtarsız iş akışı çalıştırmak için kurulumu kapatabilirsiniz. [Ayarlar](settings.md) içinden `/settings install` ile çalışan programı ve yerel dosya yollarını inceleyin.

- Eylemleri görmek için `/` yazın. Yön tuşları ve Enter ile seçin. `/help` o ekranda kullanabileceğiniz komutları listeler.
- Bir mesaj yazıp Enter ile sohbet başlatın. Örnek gösterildiğinde Tab ile metni doldurabilirsiniz. Göndermeden önce okuyun.
- Açık görünümde alttaki ipucuna bakın. Esc önceki adıma dönebilir veya pencereyi kapatabilir. Bazı işlemlerde sorunun tamamı göründükten sonra Ctrl ile belirtilen tuşa birlikte basmanız gerekir.

## Yarım kalan işleri bulun

Devam edebileceğiniz işler varsa boş giriş alanında aşağı oka basın. Yön tuşlarıyla oturum, çalıştırma veya bekleyen kararı seçip Enter ile inceleyin. Onay satırı karar ekranını, tamamlanan çalıştırma ise ayrıntıları açar. Eski sohbetler için `/resume` kullanın.

Yeni projede `/init` oluşturulacak dizinleri gösterir. Mevcut projede `/agents` ve `/workflows` ilgili katalogları açar. `/run` iş akışı seçimini başlatır. Home aynı anda tek bir çalıştırmayı yürütür.

## Kaldığınız yeri koruyarak çıkın

Home içindeki sohbette `/exit` ana ekrana döner. Ana ekranda `/exit` programdan çıkar. İş akışı sürüyorsa çıkış sorusunu dikkatle okuyun. Terminali kapatmak işi kesebilir.

[Ana ekran denetimlerine](../../../reference/cli/home.md) ve [sohbet oturumlarına](../chat/sessions.md) bakın.

## Kabuk komutlarıyla

Terminalinizin fareyle metin seçimini kullanmak için `relavium --no-mouse` yazın. Tam ekran görüntüleme veya ekran okuyucu sorunlarında `relavium --no-alt-screen` deneyin. Başka bir klasörde başlatmak için `relavium --cwd ./relavium-lab` komutunda var olan bir dizin kullanın.
