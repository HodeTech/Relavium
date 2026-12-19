# Talimatlar ve notlar

Modele karar için gereken bilgileri verin. Ekiple paylaştığınız kuralları proje talimatlarına, kişisel tercihleri notlara, tek göreve özgü kanıtları mesaja yazın.

## Proje talimatı ekleyin

Bir deneme deposunun kökünde `AGENTS.md` oluşturup “Sürüm notlarına yalnızca bir testle gösterilen değişiklikleri ekle.” gibi bir kural yazın. Klasörde yeni sohbet başlatın. Onay istendiğinde `v` ile dosyayı ve kaynağını inceleyin. Yeni bir dosyada **Approve this text** görünüyorsa Ctrl+Y ile onaylayın. Şimdilik atlamak için Ctrl+N ile **Skip for now** seçin. İçerik değişirse yeniden onay istenebilir. Alt dizinler ek talimatlar sağlayabilir.

Etkin içeriği görmek, incelemek veya onayı geri çekmek için `/context` açın. Atlanan dosyalar için `/doctor` kullanın. Otomatik yükleme ve özetleme ayarları `/settings context` bölümündedir.

Depo, `AGENTS.md`, `AGENTS.local.md` veya belirli yollar için kurallar aracılığıyla davranış önerebilir. Bu metinleri başkasının kodunu inceler gibi okuyun. İçerikleri modele gidebilir. Doğrudan komut çalıştırma yetkisi veremezler.

## Tercih kaydedin

Sohbete aşağıdaki komutlardan birini yazın. İlki bu projeye özeldir. İkincisi projeler arasında geçerlidir.

```text
/remember Bu projede sürüm notlarını Türkçe yaz.
/remember --global Kısa özetleri tercih ederim.
```

`/notes` ile proje notlarını, genel notları ve önerileri inceleyin. Öneriyi kabul etmeden önce kapsamına ve kaynağına bakın. **From your words** altında alıntı varsa söylemek istediğinizi yansıtıp yansıtmadığını kontrol edin. Modelin genel not önerileri inceleme bekler. Geçersiz notları silin. Önceki bağlamda hâlâ eski bilgi varsa yeni sohbet açın.

## Bilgiyi doğru yere koyun

Talimat ve notlara özel değerler yazmayın. Belirli dosyaları ilgilendiren kuralı `.relavium/rules/` altına koyun. Birkaç adımdan oluşan tekrar kullanılabilir yöntem için [beceri](skills.md) oluşturun. Ajan eski ayrıntıları yinelerse notları, etkin talimatları ve [oturum bağlamını](sessions.md) ayrı ayrı kontrol edin.

Başarısız bir turdan sonra `/details` ve `/activity` açın. Kayıtlı yanıt kısaltılmış veya sonraki modele iletilmemiş olabilir. Yazma sırasında klasör eksikse oluşturmayı onaylamadan önce üst klasörü ve dosyayı inceleyin. Yeniden denemeden önce hedefi diskte kontrol edin. Hata sonrasında kısmi değişiklik kalabilir.

[Talimat keşfine](../../../reference/cli/instruction-files.md) ve [notlara](../../../reference/cli/notes.md) bakın.

## Kabuk komutlarıyla

Talimat dosyalarının etkisini karşılaştırmak için `relavium chat --no-instructions` ile dosya keşfi yapmadan yeni sohbet açın.
