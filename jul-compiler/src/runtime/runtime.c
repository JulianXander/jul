/*
 * Die Laufzeit nativer Programme. Der Compiler bindet sie am Anfang des erzeugten C ein (emitter/c/native-program.ts), es gibt
 * deshalb keine Header-Datei. Texte werden noch nicht freigegeben.
 */
#include <inttypes.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#endif

/* Nicht jedes Programm verwendet alles. */
#pragma clang diagnostic ignored "-Wunused-function"

/* --- Werte --- */

/* Empty hat nur einen Wert. */
typedef unsigned char JulEmpty;
#define JUL_EMPTY ((JulEmpty)0)

/* UTF-8, ohne 0 am Ende. Unveränderlich. */
typedef struct JulText {
	int64_t byteLength;
	char bytes[];
} JulText;

/* Ein Text aus dem Quellcode. C erlaubt kein statisches Objekt vom Typ JulText mit Inhalt, die Felder liegen aber gleich. */
#define JUL_TEXT_LITERAL(name, length, content) \
	static const struct { int64_t byteLength; char bytes[(length) + 1]; } name = { length, content }
#define JUL_TEXT(name) ((const JulText *)&(name))

typedef enum JulTag { JUL_TAG_EMPTY, JUL_TAG_BOOLEAN, JUL_TAG_INTEGER, JUL_TAG_TEXT } JulTag;

/* Ein Wert, der seine Art selbst nennt, für Typen wie Or(Integer Text) und Any */
typedef struct JulValue {
	JulTag tag;
	union {
		bool boolean;
		int64_t integer;
		const JulText *text;
	} value;
} JulValue;

/* --- Abbruch --- */

static _Noreturn void jul_abort(const char *message, size_t length) {
	/* Was schon ausgegeben wurde, steht vor der Meldung. */
	fflush(stdout);
	fputs("Error: ", stderr);
	fwrite(message, 1, length, stderr);
	fputc('\n', stderr);
	exit(1);
}

static _Noreturn void jul_abort_with(const char *message) {
	jul_abort(message, strlen(message));
}

static _Noreturn void jul_crash(const JulText *message) {
	jul_abort(message->bytes, (size_t)message->byteLength);
}

static _Noreturn void jul_no_branch_matched(void) {
	jul_abort_with("no branch matched");
}

/* Laut Typen kommt das Programm hier nicht an. Ein Fehler im Compiler soll auffallen, statt falsch weiterzurechnen. */
static _Noreturn void jul_unreachable(void) {
	jul_abort_with("internal error: reached a place the types exclude");
}

/* --- Wechsel der Darstellung --- */

static JulValue jul_tag_empty(JulEmpty value) {
	(void)value;
	return (JulValue){ .tag = JUL_TAG_EMPTY };
}

static JulValue jul_tag_boolean(bool value) {
	return (JulValue){ .tag = JUL_TAG_BOOLEAN, .value.boolean = value };
}

static JulValue jul_tag_integer(int64_t value) {
	return (JulValue){ .tag = JUL_TAG_INTEGER, .value.integer = value };
}

static JulValue jul_tag_text(const JulText *value) {
	return (JulValue){ .tag = JUL_TAG_TEXT, .value.text = value };
}

static void jul_expect_tag(JulValue value, JulTag tag) {
	if (value.tag != tag) {
		jul_unreachable();
	}
}

static JulEmpty jul_untag_empty(JulValue value) {
	jul_expect_tag(value, JUL_TAG_EMPTY);
	return JUL_EMPTY;
}

static bool jul_untag_boolean(JulValue value) {
	jul_expect_tag(value, JUL_TAG_BOOLEAN);
	return value.value.boolean;
}

static int64_t jul_untag_integer(JulValue value) {
	jul_expect_tag(value, JUL_TAG_INTEGER);
	return value.value.integer;
}

static const JulText *jul_untag_text(JulValue value) {
	jul_expect_tag(value, JUL_TAG_TEXT);
	return value.value.text;
}

/* --- Integer --- */

/* Integer ist in JUL unbeschränkt, hier gibt es nur 64 Bit. Lieber abbrechen als falsch rechnen. */
static _Noreturn void jul_integer_overflow(void) {
	jul_abort_with("integers outside of 64 bits are not supported for platform native yet");
}

static int64_t jul_add(int64_t first, int64_t second) {
	int64_t result;
	if (__builtin_add_overflow(first, second, &result)) {
		jul_integer_overflow();
	}
	return result;
}

static int64_t jul_subtract(int64_t first, int64_t second) {
	int64_t result;
	if (__builtin_sub_overflow(first, second, &result)) {
		jul_integer_overflow();
	}
	return result;
}

static int64_t jul_multiply(int64_t first, int64_t second) {
	int64_t result;
	if (__builtin_mul_overflow(first, second, &result)) {
		jul_integer_overflow();
	}
	return result;
}

/* Das Vorzeichen folgt dem Dividenden. Bei -1 liefe die Division des Prozessors über, der Rest ist immer 0. */
static int64_t jul_modulo(int64_t dividend, int64_t divisor) {
	return divisor == -1 ? 0 : dividend % divisor;
}

static int64_t jul_max(int64_t first, int64_t second) {
	return first > second ? first : second;
}

/* --- Text --- */

static JulText *jul_create_text(int64_t byteLength) {
	JulText *text = malloc(sizeof(JulText) + (size_t)byteLength);
	if (!text) {
		jul_abort_with("out of memory");
	}
	text->byteLength = byteLength;
	return text;
}

static const JulText *jul_integer_to_text(int64_t value) {
	char buffer[24];
	int length = snprintf(buffer, sizeof buffer, "%" PRId64, value);
	JulText *text = jul_create_text(length);
	memcpy(text->bytes, buffer, (size_t)length);
	return text;
}

static const JulText *jul_combine_texts(int count, const JulText *const *texts) {
	int64_t byteLength = 0;
	for (int index = 0; index < count; index++) {
		byteLength += texts[index]->byteLength;
	}
	JulText *result = jul_create_text(byteLength);
	char *end = result->bytes;
	for (int index = 0; index < count; index++) {
		memcpy(end, texts[index]->bytes, (size_t)texts[index]->byteLength);
		end += texts[index]->byteLength;
	}
	return result;
}

static bool jul_texts_equal(const JulText *first, const JulText *second) {
	return first == second
		|| (first->byteLength == second->byteLength
			&& memcmp(first->bytes, second->bytes, (size_t)first->byteLength) == 0);
}

/* --- Any --- */

static bool jul_values_equal(JulValue first, JulValue second) {
	if (first.tag != second.tag) {
		return false;
	}
	switch (first.tag) {
		case JUL_TAG_EMPTY:
			return true;
		case JUL_TAG_BOOLEAN:
			return first.value.boolean == second.value.boolean;
		case JUL_TAG_INTEGER:
			return first.value.integer == second.value.integer;
		case JUL_TAG_TEXT:
			return jul_texts_equal(first.value.text, second.value.text);
	}
	jul_unreachable();
}

/* Dieselbe Ausgabe wie console.log in JavaScript */
static JulEmpty jul_log(int count, const JulValue *values) {
	const int64_t maxSafeInteger = INT64_C(9007199254740991);
	for (int index = 0; index < count; index++) {
		JulValue value = values[index];
		if (index > 0) {
			fputc(' ', stdout);
		}
		switch (value.tag) {
			case JUL_TAG_EMPTY:
				fputs("undefined", stdout);
				break;
			case JUL_TAG_BOOLEAN:
				fputs(value.value.boolean ? "true" : "false", stdout);
				break;
			case JUL_TAG_INTEGER: {
				int64_t integer = value.value.integer;
				bool isLarge = integer > maxSafeInteger || integer < -maxSafeInteger;
				printf("%" PRId64 "%s", integer, isLarge ? "n" : "");
				break;
			}
			case JUL_TAG_TEXT:
				fwrite(value.value.text->bytes, 1, (size_t)value.value.text->byteLength, stdout);
				break;
		}
	}
	fputc('\n', stdout);
	return JUL_EMPTY;
}

/* --- Programm --- */

static void jul_start(void) {
#ifdef _WIN32
	/* Sonst schreibt Windows \r\n und zeigt UTF-8 falsch an. */
	_setmode(_fileno(stdout), _O_BINARY);
	_setmode(_fileno(stderr), _O_BINARY);
	SetConsoleOutputCP(CP_UTF8);
#endif
}

static int jul_end(void) {
	return fflush(stdout) == 0 ? 0 : 1;
}
