# HTTP-Anfragen ohne verlorene Information

Idee, keine Entscheidung.

## Die Lücke

Die Operationen `textRequest$` und `blobRequest$` des Typs `Http` laufen über `httpRequest$`
([runtime.ts](../../src/runtime/runtime.ts)), das den Body sofort mit `response.text()` bzw.
`response.blob()` vollständig einliest. Dabei geht verloren:

- **Status und Header** bei Erfolg: `201` und `200` sind nicht zu unterscheiden, `Content-Type`,
  `ETag`, `Location` und die URL nach Redirects (`response.url`) sind nicht erreichbar.
- **Der Body bei Fehlern**: Bei `!response.ok` kommt nur `new Error(statusText)` an. Fehlerdetails
  einer API (etwa JSON bei 400/422) und der Statuscode selbst fehlen. Unter HTTP/2 ist
  `statusText` immer leer, der Error ist dann ganz ohne Inhalt.
- **Die Art des Fehlers**: Timeout, Netzfehler und abgelehnte Anfrage kommen alle als `Error` an und unterscheiden sich nur
  im Text der Meldung. Ein Programm kann nicht verschieden darauf reagieren (wiederholen, anmelden, melden).
- **Streaming**: Weder Fortschritt noch Verarbeitung während des Ladens (NDJSON, Antworten im Stil
  von Server-Sent-Events) noch große Dateien ohne vollständiges Puffern.
- **fetch-Optionen** wie `credentials`, `redirect`, `cache`, `mode`, `keepalive`.
- **Timeout-Semantik**: `timeoutMs` gilt für die ganze Antwort. Ein großer Download über eine
  langsame Leitung bricht ab, obwohl Daten fließen.

Was bleiben soll: `complete()` auf den Ergebnis-Stream bricht die Anfrage ab.

## Download-Fortschritt

Über `response.body.getReader()` Chunks lesen, `loaded` aufaddieren, `total` aus `Content-Length`.
Am Ende `new Blob(chunks, { type })` bzw. `TextDecoder` mit `{ stream: true }`.

Fallstricke:

- `Content-Length` fehlt oft (chunked transfer), `total` ist also optional.
- Bei `Content-Encoding: gzip`/`br` nennt `Content-Length` die komprimierte Größe, die Chunks sind
  schon entpackt: `loaded` kann `total` übersteigen. Begrenzen oder `total` dann weglassen.
- Chunks kommen teils sehr dicht. Ein Push je Chunk ist korrekt, kann eine UI aber fluten.
  Drosseln wäre Sache des Konsumenten, nicht der Runtime.

## Skizze: ein Primitiv, das nichts verbirgt

```jul
HttpProgress = [loaded: Integer total: Or([] Integer)]
HttpResponse = [status: Integer headers: Dictionary(Text) body: Blob]

httpRequest$ = native(
	(
		url: Text
		method: Text
		idleTimeoutMs: Float
		headers: Or([] Dictionary(Text))
		body: Any
	) ~> FiniteStream(Or([] HttpProgress HttpResponse HttpRequestError))
	…
)
```

- Ablauf: `()`, dann beliebig viele `HttpProgress`, dann genau ein `HttpResponse` oder
  `HttpRequestError`, dann beendet. Nach dem Ende ist der letzte Wert immer das Ergebnis, wer nur das will, übergeht
  die Zwischenwerte.
- Ein Status außerhalb von 2xx ist ein `HttpResponse` mit Status und Body, kein Fehler. Ein Fehler
  heißt hier, dass es keine vollständige Antwort gibt (Netz, Timeout), siehe [Fehlertypen](#fehlertypen). Das löst auch das TODO zur
  Fehlerbehandlung in `httpRequest$`.
- Unterschieden wird über `?` nach Typ, wie heute zwischen `Blob` und `Error`.
- Timeout als Leerlauf-Timeout, der bei jedem Chunk neu startet.
- `textRequest$` und `blobRequest$` bleiben als Abkürzungen, möglichst in JUL auf
  `httpRequest$` aufgebaut.

Verworfene Variante: zwei Streams (`[progress$ = … response$ = …]`). Einfacher zu konsumieren,
aber offen, welcher von beiden beim Beenden die Anfrage abbricht, und umständlicher im Typ.

## Fehlertypen

Gewöhnliche Records statt `Error`, unterschieden am Feld `type`:

```jul
# Die Anfrage kam nicht rechtzeitig zu Ende.
HttpTimeout = [type: §timeout§]
# Es gab keine oder keine vollständige Antwort: kein Netz, Name nicht auflösbar, Verbindung abgebrochen, CORS.
HttpNetworkError = [
	type: §network§
	message: Text
]
# Der Server hat geantwortet, aber mit einem Status außerhalb von 2xx.
HttpStatusError = [
	type: §status§
	status: Integer
	body: Text
]
# Was beim Primitiv schiefgehen kann.
HttpRequestError = Or(HttpTimeout HttpNetworkError)
# Was bei den Abkürzungen schiefgehen kann.
HttpError = Or(HttpRequestError HttpStatusError)
```

- **Zwei Unionen, weil der Status nur bei den Abkürzungen ein Fehler ist.** `httpRequest$` liefert ihn im `HttpResponse`. `textRequest$`
  und `blobRequest$` versprechen den Inhalt, dort steht `Or([] Text HttpError)` bzw. `Or([] Blob HttpError)`.
- **Keine neue Sprachfunktion nötig.** Ein vergessener Fall ist JUL5100, ein behandelter verschwindet aus dem Typ, und wer den Fehler
  weiterreicht, bekommt ihn im abgeleiteten Rückgabetyp.
- **`complete()` ist kein Fehler.** Der Stream ist dann schon beendet, es kommt kein Wert mehr an.
- **Unabhängig vom Primitiv machbar.** Die Fehlertypen gehen auch mit den heutigen beiden Operationen, als erster Schritt.

Verwendung:

```jul
describe = (result: Or(Text HttpError)) -> Text =>
	result ?
		(text: Text) => text
		[HttpTimeout] => §Der Server antwortet nicht.§
		[HttpNetworkError] => §Keine Verbindung.§
		(failure: HttpStatusError) => §Abgelehnt: §(failure/body)§
```

Was sich ändert:

- **Ein Zweig `[Error]` fängt diese Fehler nicht mehr.** Die Records sind kein `Error`. In `jul-examples` und yugioh gibt es keinen solchen
  Zweig für eine HTTP-Antwort.
- **`createTestHttp`** nimmt als Antwort `Or(Text Blob HttpError)` statt `Or(Text Blob Error)`. Tests können damit jeden Fall nachstellen.

Offen:

- **Anfrage ohne passende Antwort in `createTestHttp`:** heute ein `Error` mit der Adresse. Als `HttpNetworkError` könnte das Programm ihn
  als gewöhnlichen Netzfehler behandeln, und der Test bliebe trotz fehlender Antwort grün. `crash` passt eher, es ist ein Fehler im Test.
- **Ungültige Adresse oder ungültiger Header:** `fetch` lehnt beides mit einem `TypeError` ab, wie einen Netzfehler. Entweder zählt es als
  `HttpNetworkError`, oder die Runtime prüft vorher.
- **`body` bei `HttpStatusError`:** als Text lesbar für Meldungen und JSON, bei Binärdaten unbrauchbar. Wer mehr braucht, nimmt das Primitiv.
- **`parseInteger`, `parseFloat`, `parseJson`** bleiben bei `Error`: Es gibt nur einen Grund zu scheitern, die Meldung reicht.

## Upload-Fortschritt

Mit fetch nicht möglich. Streaming-Request-Bodies (`duplex: 'half'`) gibt es nur in Chromium und
über HTTP/2, einen Fortschritt liefern sie trotzdem nicht. Einziger Weg ist `XMLHttpRequest` mit
`upload.onprogress`, das es in Node nicht gibt, während die Runtime auch in CLI-Bundles läuft. Wäre
ein eigenes, nur im Browser verfügbares Builtin; zurückstellen, bis es jemand braucht.
