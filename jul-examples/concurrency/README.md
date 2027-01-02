# Nebenläufigkeit

Häufige Fälle, nur mit Streams: Debounce, Suche, bei der nur die neueste zählt, gleichzeitiges Laden, Frist, Polling und eine geteilte
Anfrage. Anfragen gehen über ein `Http`, das die Tests nachstellen. Wer die Zeit braucht, bekommt eine `Clock` als Parameter: Die Tests erzeugen mit `createTestClock` eine eigene, stellen sie mit `advanceTime` vor und prüfen vor allem, was **nicht** mehr passiert, nachdem etwas überholt oder
beendet ist.
