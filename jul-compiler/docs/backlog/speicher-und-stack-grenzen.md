# Speicher- und Stackgrenzen für native

Idee, nicht entschieden. Frage: Lassen sich Stapelüberlauf und Speichermangel statisch ausschließen, wenn die Größen von Stack
und Speicher bekannt sind? Für beliebige Programme ist das nicht entscheidbar, ein Compiler kann aber ablehnen, was er nicht
beweisen kann.

Unabhängig davon ist entschieden ([entscheidungen.md](../entscheidungen.md), „Native: kein falscher Speicherzugriff“): Beides endet nativ mit einer
Meldung, nie mit einem falschen Speicherzugriff.

## Stack: Analyse im nativen Backend

Ohne Rekursion ist die größte Aufruftiefe der längste Weg im Aufrufgraphen, gewichtet mit der Größe der Stackframes. Für Ada und C
gibt es dafür Werkzeuge, MISRA C verbietet Rekursion auch deshalb.

- **Endrekursion** ist schon eine Schleife.
- **Andere Rekursion** braucht eine bewiesene Obergrenze: einen Parameter mit begrenztem Zahlenbereich, der bei jedem Aufruf sinkt.
  Zahlenbereiche gibt es im Typsystem, die Prüfung auf das Sinken fehlt.
- **Callbacks:** Es muss feststehen, welche Funktionen an einer Stelle ankommen können. Ein nativer Build kennt das ganze Programm.

**Vorschlag:** Der Compiler nennt den größten Stackbedarf oder die Rekursionen, die ihn unbegrenzt machen. Zuerst nur als Bericht.

## Speicher: Budget statt Beweis

Ein Beweis bräuchte eine Höchstgröße in jedem Typ. Heute sind `List`, `Dictionary`, `Text` und `Integer` unbegrenzt. Jede Verkettung
müsste ihre Grenze beweisen, dazu die Summe aller gleichzeitig lebenden Werte, etwa in einer Transpositionstabelle. Hume und
Resource Aware ML leiten solche Schranken her, aber nur für eingeschränkte Programme.

**Vorschlag:** ein festes Budget, das beim Start reserviert und einmal beschrieben wird (Linux kann Speicher zusagen, den es später
nicht hat). Reicht es nicht, bricht das Programm mit einer Meldung ab. TigerBeetle belegt seinen Speicher ebenso fest beim Start. Auf
dem R36S macht ein Budget den Bedarf früh sichtbar.

## Offen

- Wo das Budget steht (`jul-config.yaml` je Target) und ob es einen Standardwert gibt.
- Ob der Stackbericht später eine Pflicht wird, etwa je Target.
