# NEVERREST V2 aufspielen und testen

## Firmware per USB aufspielen

1. Den **Seeed XIAO nRF52840 Sense** ohne Akku per USB-C-Datenkabel anschließen.
2. **RST zweimal kurz drücken.** `NEVERREST-V2-XIAO-Sense.uf2` auf das erscheinende Laufwerk **XIAO-SENSE** kopieren. Der XIAO startet nach dem Kopieren automatisch neu. [Seeed-Anleitung für den UF2-Modus](https://wiki.seeedstudio.com/XIAO_BLE_HA/#step-1---install-circuitpython)
3. Den XIAO stromlos machen und den **DFRobot Fermion MAX30102 SEN0344 V2.0** auf I²C stellen. Die vier Leitungen gemäß Tabelle anschließen.

| XIAO | SEN0344 V2.0 |
| --- | --- |
| 3V3 | VCC |
| GND | GND |
| D4 / SDA | SDA |
| D5 / SCL | SCL |

4. Per USB einschalten und in Chrome die [NEVERREST-App auf GitHub Pages](https://h-shyp.github.io/neverrest/#device) öffnen. **NEVERREST verbinden** klicken, das Armband auswählen und die Kopplung bestätigen, falls Chrome oder das Betriebssystem danach fragt. [Browser-Unterstützung bei Chrome](https://developer.chrome.com/docs/capabilities/bluetooth)
5. Auf dem offenen Aufbau den Puls mit Finger auf dem Sensor und die Bewegung beim Bewegen der Platine prüfen. Vor dem Anstecken des geschützten 3,7-V-Akkus die Polarität am Stecker mit einem Multimeter bestätigen. Dann einen Test mit Akku durchführen. Die angezeigte Akkuspannung mit dem Multimeter vergleichen. Der Ladestrom bleibt bei Seeeds Einstellung von ca. 50 mA. [Seeed-Akkuhinweise](https://wiki.seeedstudio.com/XIAO_BLE/#battery-charging-current)
6. Die App bei laufendem Armband trennen, mindestens eine Minute warten und wieder verbinden. Unter **Verlauf** sollten die fehlenden Punkte erscheinen. Danach ins Gehäuse einsetzen und Puls am Handgelenk, Signalstärke und Akkulaufzeit prüfen.

## Was die App anzeigt

- Das Armband sendet alle vier Sekunden Puls, Bewegung und Akkuwerte. Die Firmware misst die Akkuspannung ungefähr einmal pro Minute. Der ADC bekommt für den hochohmigen Spannungsteiler 40 µs Erfassungszeit. Prozent ist eine Schätzung anhand der LiPo-Spannung. [Nordic-Datenblatt zum ADC](https://docs.nordicsemi.com/r/bundle/ps_nrf52840/page/saadc.html?section=topic)
- Beim Verbinden setzt die App die Uhrzeit und lädt fehlende Messpunkte aus dem Armband nach. Bei einem Neustart vor dem ersten Zeitabgleich können ältere Messpunkte ohne Uhrzeit bleiben. Diese erscheinen im JSON-Export. Die App hält datierte Armbandwerte bis zu sieben Tage im Browser vor und zeigt Kurven für eine Stunde oder 24 Stunden.
- Der serielle Monitor bei 115200 Baud zeigt nach einem Neustart `NEVERREST QSPI` für den dauerhaften Ringspeicher mit rund 36 Stunden Kapazität oder `NEVERREST RAM fallback` für rund 17 Minuten flüchtigen Speicher. Der RAM-Verlauf geht beim Neustart verloren.
- Schlafphasen, Herzfrequenzvariabilität und biologisches Alter sind beim Armband erst mit den dafür nötigen Messdaten verfügbar. Die Beispieldaten sind als Demo gekennzeichnet.
- Firmware-Build, Ringspeicher und Browser-Verbindung wurden mit simuliertem Armband geprüft. Puls am Handgelenk, Akkuanzeige, Laden und Laufzeit müssen am aufgebauten Gerät getestet werden.

## Quellcode neu kompilieren

Für den normalen Start genügt die fertige UF2-Datei. Bei Änderungen am Sketch verwende **Seeed nRF52 Boards 1.1.13** mit dem Board **Seeed XIAO nRF52840 Sense** (`Seeeduino:nrf52:xiaonRF52840Sense`). Wende im Stamm des Boardpakets vor dem Kompilieren `seeed-nrf52-1.1.13.patch` mit `patch -p1` an. Das stellt bei der Initialisierung vor `setup()` den Akku-Messpin P0.14 auf LOW. Das mitgelieferte Firmware-Abbild enthält diese Änderung. [Seeeds Vorgabe zum Messpin](https://wiki.seeedstudio.com/XIAO_BLE/#q3-what-are-the-considerations-when-using-xiao-nrf52840-sense-for-battery-charging)

Die Boardverwalter-URL lautet

```text
https://files.seeedstudio.com/arduino/package_seeeduino_boards_index.json
```

Für die UF2-Datei kann das im Boardpaket enthaltene `tools/uf2conv/uf2conv.py` mit der Familienkennung `0xADA52840` verwendet werden.

```sh
python3 tools/uf2conv/uf2conv.py -f 0xADA52840 -c -o NEVERREST-V2-XIAO-Sense.uf2 /pfad/zur/Neverrest.ino.hex
```
