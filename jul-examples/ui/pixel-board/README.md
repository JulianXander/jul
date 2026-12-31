# Zeichenfläche

Alle, die die Seite offen haben, malen auf derselben Fläche mit 32 × 32 Zellen.

```bash
node ../../../jul-compiler/out/cli/cli.js
node out/node/bundle.js
```

Danach `http://localhost:8080` in zwei Fenstern öffnen.

Die Browser schicken Aktionen (färben, füllen). Der Server hält die Fläche, prüft jede Aktion und verteilt, was sich geändert hat. Wer neu
dazukommt, bekommt erst die ganze Fläche. Die Fläche ist groß und eine Änderung klein, deshalb lohnen sich Deltas.

- `board-logic.jul`: Fläche, Aktionen, Deltas, für beide Seiten
- `node/`: Server
- `browser/`: Oberfläche
