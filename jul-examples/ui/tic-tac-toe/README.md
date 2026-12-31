---
category: Oberfläche
files: browser/main.jul, browser/dom.ts, tic-tac-toe-logic.jul, tic-tac-toe-logic.test.jul
html: browser/index.html
height: 14rem
---
# Tic Tac Toe

Zwei Spieler setzen abwechselnd x und o, wer zuerst drei in einer Reihe hat, gewinnt. Die Spiellogik steht in einer eigenen Datei mit Tests.

Quelle der Oberfläche im Browser sind nur die Aktionen der Spieler. Der Spielstand ist daraus mit `aggregate$` gefaltet, Zellen, Status und Knöpfe sind mit `map$` abgeleitet.
