/**
 * Etwas, das es für native noch nicht gibt. Der Code ist richtig, nur nicht für dieses Ziel übersetzbar: Aus dem Fehler wird
 * eine Meldung an der Anweisung, nie ein Programm, das falsch rechnet.
 */
export class UnsupportedError extends Error {
	/** Setzt den Satz „… is not supported for platform native yet“ fort. */
	constructor(readonly what: string) {
		super(`${what} is not supported for platform native yet`);
	}
}

/** Folgt aus einer Stelle, die schon gemeldet ist. */
export class AlreadyReportedError extends Error { }
