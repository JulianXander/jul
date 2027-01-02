/*
 * Die Laufzeit nativer Programme. Der Compiler bindet sie am Anfang des erzeugten C ein (emitter/c/native-program.ts), es gibt
 * deshalb keine Header-Datei.
 *
 * Speicher: Große Integer, Brüche, Texte, Listen, Dictionaries, Funktionen, Streams und Errors zählen, wie viele Stellen auf sie verweisen, und verschwinden mit der letzten.
 * Sie sind unveränderlich und enthalten nur, was es vor ihnen gab, Zyklen entstehen also nicht. Eine Funktion, die sich selbst
 * aufruft, verwendet dafür self und keine Kopie ihres eigenen Werts. Die Ausnahme sind Streams, siehe dort.
 * - Argumente sind geliehen: Der Aufrufer behält seinen Verweis, bis der Aufruf fertig ist.
 * - Ein Ergebnis gehört dem Aufrufer. Ausnahme sind die Zugriffe auf Teile (jul_get_element, jul_get_field, jul_destructure),
 *   ihr Ergebnis ist geliehen und gilt, solange es das Ganze gibt.
 * - Was in einen neuen Wert kommt (jul_create_list, jul_append …), geht in dessen Besitz über.
 */
#include <float.h>
#include <inttypes.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#endif

/* Jede Rechnung rundet einzeln, sonst hinge das Ergebnis vom Prozessor ab. */
#pragma STDC FP_CONTRACT OFF

/* Nicht jedes Programm verwendet alles. */
#pragma clang diagnostic ignored "-Wunused-function"

/* --- Werte --- */

/* Empty hat nur einen Wert. */
typedef unsigned char JulEmpty;
#define JUL_EMPTY ((JulEmpty)0)

typedef enum JulKind {
	JUL_KIND_LARGE_INTEGER,
	JUL_KIND_FRACTION,
	JUL_KIND_TEXT,
	JUL_KIND_LIST,
	JUL_KIND_SHAPE,
	JUL_KIND_DICTIONARY,
	JUL_KIND_FUNCTION,
	JUL_KIND_STATEFUL_FUNCTION,
	JUL_KIND_STREAM,
	JUL_KIND_ERROR
} JulKind;

/* Der Anfang jedes Werts, der eigenen Speicher hat */
typedef struct JulObject {
	union {
		/* Wie viele Stellen auf den Wert verweisen, JUL_STATIC bei einem aus dem Programm selbst */
		int64_t referenceCount;
		/* Nur beim Freigeben: der nächste, der noch an der Reihe ist */
		struct JulObject *nextToFree;
	};
	JulKind kind;
	/* Woher der Speicher kommt, siehe jul_allocate_memory */
	uint32_t sizeClass;
} JulObject;

#define JUL_STATIC INT64_C(-1)

/* Ein Integer, der nicht in 64 Bit passt. Was passt, liegt nie so: Derselbe Wert hat immer dieselbe Form. */
typedef struct JulLargeInteger {
	JulObject object;
	bool isNegative;
	int64_t length;
	/* Der Betrag zur Basis 2^32, die niedrigste Stelle zuerst, die höchste ist nicht 0 */
	uint32_t digits[];
} JulLargeInteger;

/* Ein großer Integer aus dem Quellcode */
#define JUL_LARGE_INTEGER_LITERAL(name, isNegative, count, ...) \
	static struct { JulObject object; bool negative; int64_t length; uint32_t digits[count]; } name = \
		{ { { JUL_STATIC }, JUL_KIND_LARGE_INTEGER, 0 }, isNegative, count, { __VA_ARGS__ } }
#define JUL_LARGE_INTEGER(name) ((JulLargeInteger *)&(name))

/* UTF-8, ohne 0 am Ende */
typedef struct JulText {
	JulObject object;
	int64_t byteLength;
	char bytes[];
} JulText;

/* Ein Text aus dem Quellcode. C erlaubt kein statisches Objekt vom Typ JulText mit Inhalt, die Felder liegen aber gleich. */
#define JUL_TEXT_LITERAL(name, length, content) \
	static struct { JulObject object; int64_t byteLength; char bytes[(length) + 1]; } name = \
		{ { { JUL_STATIC }, JUL_KIND_TEXT, 0 }, length, content }
#define JUL_TEXT(name) ((JulText *)&(name))

struct JulFraction;
struct JulList;
struct JulDictionary;
struct JulFunction;
struct JulStream;
struct JulError;

/* Ab JUL_TAG_LARGE_INTEGER hat der Wert eigenen Speicher, siehe jul_is_counted. */
typedef enum JulTag {
	JUL_TAG_EMPTY,
	JUL_TAG_BOOLEAN,
	/* Auch jede ganze Zahl bis ±JUL_MAX_SAFE_INTEGER, die aus einem Float kommt: Derselbe Wert hat immer dieselbe Kennung. */
	JUL_TAG_INTEGER,
	JUL_TAG_FLOAT,
	JUL_TAG_LARGE_INTEGER,
	JUL_TAG_FRACTION,
	JUL_TAG_TEXT,
	JUL_TAG_LIST,
	JUL_TAG_DICTIONARY,
	JUL_TAG_FUNCTION,
	JUL_TAG_STREAM,
	JUL_TAG_ERROR
} JulTag;

/* Ein Wert, der seine Art selbst nennt, für Typen wie Or(Integer Text) und Any und für alles, was in einem anderen Wert liegt */
typedef struct JulValue {
	JulTag tag;
	union {
		bool boolean;
		int64_t integer;
		double floating;
		JulObject *object;
		JulLargeInteger *largeInteger;
		struct JulFraction *fraction;
		JulText *text;
		struct JulList *list;
		struct JulDictionary *dictionary;
		struct JulFunction *function;
		struct JulStream *stream;
		struct JulError *error;
	} value;
} JulValue;

static bool jul_is_counted(JulValue value) {
	return value.tag >= JUL_TAG_LARGE_INTEGER;
}

/* Immer gekürzt, der Nenner ist größer als 1, das Vorzeichen steht im Zähler. Beide sind Integer. */
typedef struct JulFraction {
	JulObject object;
	JulValue numerator;
	JulValue denominator;
} JulFraction;

/* Ein Bruch aus dem Quellcode. Seine Teile stehen in den beiden Formen darunter da, statische Werte erlauben in C keinen Aufruf. */
#define JUL_FRACTION_LITERAL(name, numerator, denominator) \
	static JulFraction name = { { { JUL_STATIC }, JUL_KIND_FRACTION, 0 }, numerator, denominator }
#define JUL_STATIC_INTEGER(integerValue) { .tag = JUL_TAG_INTEGER, .value.integer = integerValue }
#define JUL_STATIC_LARGE_INTEGER(name) { .tag = JUL_TAG_LARGE_INTEGER, .value.largeInteger = JUL_LARGE_INTEGER(name) }

/* Die übrigen Teile von Listen und Dictionaries, die schon beim Start da sind */
#define JUL_STATIC_EMPTY { .tag = JUL_TAG_EMPTY }
#define JUL_STATIC_BOOLEAN(booleanValue) { .tag = JUL_TAG_BOOLEAN, .value.boolean = booleanValue }
#define JUL_STATIC_FRACTION(name) { .tag = JUL_TAG_FRACTION, .value.fraction = &(name) }
#define JUL_STATIC_TEXT(name) { .tag = JUL_TAG_TEXT, .value.text = JUL_TEXT(name) }
#define JUL_STATIC_LIST(name) { .tag = JUL_TAG_LIST, .value.list = JUL_LIST(name) }
#define JUL_STATIC_DICTIONARY(name) { .tag = JUL_TAG_DICTIONARY, .value.dictionary = JUL_DICTIONARY(name) }

/* Nie leer, das ist Empty. */
typedef struct JulList {
	JulObject object;
	int64_t length;
	JulValue elements[];
} JulList;

/* Eine Liste aus einer Datendatei */
#define JUL_LIST_LITERAL(name, count, ...) \
	static struct { JulObject object; int64_t length; JulValue elements[count]; } name = \
		{ { { JUL_STATIC }, JUL_KIND_LIST, 0 }, count, { __VA_ARGS__ } }
#define JUL_LIST(name) ((JulList *)&(name))

/* Die Schlüssel eines Dictionary in der Reihenfolge ihrer Werte. Alle Records eines Literals teilen sich eine Form. */
typedef struct JulShape {
	JulObject object;
	int64_t length;
	JulText *keys[];
} JulShape;

#define JUL_SHAPE_LITERAL(name, count, ...) \
	static struct { JulObject object; int64_t length; JulText *keys[count]; } name = \
		{ { { JUL_STATIC }, JUL_KIND_SHAPE, 0 }, count, { __VA_ARGS__ } }
#define JUL_SHAPE(name) ((JulShape *)&(name))

typedef struct JulDictionary {
	JulObject object;
	JulShape *shape;
	JulValue values[];
} JulDictionary;

/* Ein Dictionary aus einer Datendatei */
#define JUL_DICTIONARY_LITERAL(name, shapeName, count, ...) \
	static struct { JulObject object; JulShape *shape; JulValue values[count]; } name = \
		{ { { JUL_STATIC }, JUL_KIND_DICTIONARY, 0 }, JUL_SHAPE(shapeName), { __VA_ARGS__ } }
#define JUL_DICTIONARY(name) ((JulDictionary *)&(name))

/*
 * Der Code einer Funktion, die ein Wert ist. Wer sie aufruft, kennt nur ihren Typ, und der erlaubt ihr weniger Parameter: Deshalb
 * bekommt sie alle Argumente mit Kennung und nimmt sich, was sie braucht. Argumente sind geliehen, das Ergebnis gehört dem Aufrufer.
 */
typedef JulValue (*JulCode)(struct JulFunction *self, int64_t count, const JulValue *arguments);

typedef struct JulFunction {
	JulObject object;
	JulCode code;
	int64_t captureCount;
	/* Kopien der Variablen von außen, die sie verwendet */
	JulValue captures[];
} JulFunction;

/*
 * Eine Funktion aus einer .c-Datei mit eigenem Zustand, den JUL nicht kennt. Beginnt wie JulFunction und wird überall als solche
 * verwendet.
 */
typedef struct JulStatefulFunction {
	JulObject object;
	JulCode code;
	int64_t captureCount;
	void *state;
	/* Läuft, wenn niemand mehr auf die Funktion verweist. */
	void (*freeState)(void *state);
} JulStatefulFunction;

/* Eine Liste im Aufbau. Ohne Elemente hat sie noch keinen Speicher. */
typedef struct JulListBuilder {
	JulList *list;
	int64_t capacity;
} JulListBuilder;

/* Ein Wert, der sich mit der Zeit ändert. Als einziger ist er veränderlich, er ist nur sich selbst gleich. */
typedef struct JulStream {
	JulObject object;
	/* false: Ein abgeleiteter Stream wurde noch nie berechnet. */
	bool hasValue;
	bool isCompleted;
	/* Steckt ein Timer dahinter, endet er mit seinem letzten Abonnenten. Ein abgeleiteter Stream übernimmt das von seinen Quellen, siehe jul_adopt_from. */
	bool stopsWithoutListeners;
	/* Wer nie einen Abonnenten hatte, läuft weiter. */
	bool lostLastListener;
	/* Die Änderung, zu der lastValue gehört, siehe jul_process_id */
	int64_t lastProcessId;
	JulValue lastValue;
	/* Berechnet einen abgeleiteten Stream und bekommt ihn als Argument. NULL bei einem, in den das Programm schreibt. */
	JulFunction *compute;
	JulListBuilder listeners;
	/* Sie bekommen den beendeten Stream als Argument. */
	JulListBuilder completionListeners;
	/* Wer stopsWithoutListeners übernimmt, sobald es hier gilt: abwechselnd der Listener in listeners und der abgeleitete Stream */
	JulListBuilder adopters;
	/* Nur bei flatMergeMap$: die laufenden inneren Streams */
	JulListBuilder inners;
#ifdef JUL_CHECK_LEAKS
	struct JulStream *previousLive;
	struct JulStream *nextLive;
#endif
} JulStream;

typedef struct JulError {
	JulObject object;
	JulText *message;
} JulError;

/* Eine Funktion auf oberster Ebene als Wert */
#define JUL_FUNCTION_LITERAL(name, code) static JulFunction name = { { { JUL_STATIC }, JUL_KIND_FUNCTION, 0 }, code, 0 }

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

/* Laut Typen kommt das Programm hier nicht an. Ein Fehler im Compiler soll auffallen, statt falsch weiterzurechnen. */
static _Noreturn void jul_unreachable(void) {
	jul_abort_with("internal error: reached a place the types exclude");
}

/* --- Speicher --- */

/*
 * Mit JUL_CHECK_LEAKS zählt das Programm, was es nicht freigibt, und jeder Zugriff auf den Zähler eines schon freigegebenen Werts bricht
 * ab. Der Speicher bleibt dafür belegt.
 */
#ifdef JUL_CHECK_LEAKS
#define JUL_FREED INT64_C(-2)
static int64_t jul_live_objects = 0;
/* Wie oft das Programm Speicher verlangt hat und wie viel, auch wenn er aus einer Liste freier Plätze kam */
static int64_t jul_allocation_count = 0;
static int64_t jul_allocated_bytes = 0;
static JulStream *jul_live_streams = NULL;
#endif

static void jul_count_allocation(size_t size) {
#ifdef JUL_CHECK_LEAKS
	jul_allocation_count++;
	jul_allocated_bytes += (int64_t)size;
#else
	(void)size;
#endif
}

static void *jul_allocate_from_system(size_t size) {
	void *memory = malloc(size);
	if (!memory) {
		jul_abort_with("out of memory");
	}
	return memory;
}

/* Speicher, der kein Wert ist. Der Aufrufer gibt ihn mit free zurück. */
static void *jul_allocate_bytes(size_t size) {
	jul_count_allocation(size);
	return jul_allocate_from_system(size);
}

/*
 * Die meisten Werte sind klein und leben kurz. Für sie gibt es je Größe eine Liste freier Plätze, malloc und free wären um ein
 * Vielfaches langsamer. Ein Platz behält seine Größe, ans Betriebssystem geht er nicht zurück.
 * Klasse n fasst n * JUL_SIZE_STEP Bytes. Was größer ist, hat Klasse 0 und kommt von malloc.
 */
#define JUL_SIZE_STEP 16
#define JUL_SIZE_CLASS_COUNT 17
#define JUL_CHUNK_SIZE 65536

static JulObject *jul_free_places[JUL_SIZE_CLASS_COUNT];
static char *jul_chunk_position = NULL;
static size_t jul_chunk_rest = 0;

static JulObject *jul_allocate_memory(size_t size) {
	size_t sizeClass = (size + JUL_SIZE_STEP - 1) / JUL_SIZE_STEP;
	JulObject *object;
	if (sizeClass >= JUL_SIZE_CLASS_COUNT) {
		object = jul_allocate_from_system(size);
		object->sizeClass = 0;
		return object;
	}
	object = jul_free_places[sizeClass];
	if (object) {
		jul_free_places[sizeClass] = object->nextToFree;
		return object;
	}
	size_t placeSize = sizeClass * JUL_SIZE_STEP;
	if (jul_chunk_rest < placeSize) {
		jul_chunk_position = jul_allocate_from_system(JUL_CHUNK_SIZE);
		jul_chunk_rest = JUL_CHUNK_SIZE;
	}
	object = (JulObject *)jul_chunk_position;
	jul_chunk_position += placeSize;
	jul_chunk_rest -= placeSize;
	object->sizeClass = (uint32_t)sizeClass;
	return object;
}

static void jul_free_memory(JulObject *object) {
	if (object->sizeClass == 0) {
		free(object);
		return;
	}
	object->nextToFree = jul_free_places[object->sizeClass];
	jul_free_places[object->sizeClass] = object;
}

/* Der erste Verweis gehört dem Aufrufer. */
static void *jul_allocate(JulKind kind, size_t size) {
	jul_count_allocation(size);
	JulObject *object = jul_allocate_memory(size);
	object->referenceCount = 1;
	object->kind = kind;
#ifdef JUL_CHECK_LEAKS
	/* Nicht beschriebener Speicher ist nie zufällig 0, ein fehlendes abschließendes NUL fällt so jedes Mal auf. */
	memset((char *)object + sizeof(JulObject), 0xAA, size - sizeof(JulObject));
	jul_live_objects++;
#endif
	return object;
}

static void jul_retain_object(JulObject *object) {
#ifdef JUL_CHECK_LEAKS
	if (object->referenceCount == JUL_FREED || object->referenceCount == 0) {
		jul_abort_with("internal error: use of a freed value");
	}
#endif
	if (object->referenceCount != JUL_STATIC) {
		object->referenceCount++;
	}
}

/* true: Das war der letzte Verweis. */
static bool jul_drop_reference(JulObject *object) {
#ifdef JUL_CHECK_LEAKS
	if (object->referenceCount == JUL_FREED || object->referenceCount == 0) {
		jul_abort_with("internal error: a value is freed twice");
	}
#endif
	return object->referenceCount != JUL_STATIC && --object->referenceCount == 0;
}

static void jul_release_part(JulObject *object, JulObject **toFree) {
	if (jul_drop_reference(object)) {
		object->nextToFree = *toFree;
		*toFree = object;
	}
}

static void jul_release_parts(const JulValue *values, int64_t count, JulObject **toFree) {
	for (int64_t index = 0; index < count; index++) {
		if (jul_is_counted(values[index])) {
			jul_release_part(values[index].value.object, toFree);
		}
	}
}

static void jul_release_builder_part(const JulListBuilder *builder, JulObject **toFree) {
	if (builder->list) {
		jul_release_part(&builder->list->object, toFree);
	}
}

/* Ohne Rekursion: Eine tief verschachtelte Liste liefe sonst über den Stapel hinaus. */
static __attribute__((noinline)) void jul_free_object(JulObject *object) {
	object->nextToFree = NULL;
	JulObject *toFree = object;
	while (toFree) {
		JulObject *current = toFree;
		toFree = current->nextToFree;
		switch (current->kind) {
			case JUL_KIND_LARGE_INTEGER:
			case JUL_KIND_TEXT:
				break;
			case JUL_KIND_FRACTION: {
				JulFraction *fraction = (JulFraction *)current;
				jul_release_parts(&fraction->numerator, 1, &toFree);
				jul_release_parts(&fraction->denominator, 1, &toFree);
				break;
			}
			case JUL_KIND_LIST: {
				JulList *list = (JulList *)current;
				jul_release_parts(list->elements, list->length, &toFree);
				break;
			}
			case JUL_KIND_SHAPE: {
				JulShape *shape = (JulShape *)current;
				for (int64_t index = 0; index < shape->length; index++) {
					jul_release_part(&shape->keys[index]->object, &toFree);
				}
				break;
			}
			case JUL_KIND_DICTIONARY: {
				JulDictionary *dictionary = (JulDictionary *)current;
				jul_release_parts(dictionary->values, dictionary->shape->length, &toFree);
				jul_release_part(&dictionary->shape->object, &toFree);
				break;
			}
			case JUL_KIND_FUNCTION: {
				JulFunction *function = (JulFunction *)current;
				jul_release_parts(function->captures, function->captureCount, &toFree);
				break;
			}
			case JUL_KIND_STATEFUL_FUNCTION: {
				JulStatefulFunction *function = (JulStatefulFunction *)current;
				function->freeState(function->state);
				break;
			}
			case JUL_KIND_STREAM: {
				JulStream *stream = (JulStream *)current;
				jul_release_parts(&stream->lastValue, 1, &toFree);
				if (stream->compute) {
					jul_release_part(&stream->compute->object, &toFree);
				}
				jul_release_builder_part(&stream->listeners, &toFree);
				jul_release_builder_part(&stream->completionListeners, &toFree);
				jul_release_builder_part(&stream->adopters, &toFree);
				jul_release_builder_part(&stream->inners, &toFree);
#ifdef JUL_CHECK_LEAKS
				if (stream->previousLive) {
					stream->previousLive->nextLive = stream->nextLive;
				}
				else {
					jul_live_streams = stream->nextLive;
				}
				if (stream->nextLive) {
					stream->nextLive->previousLive = stream->previousLive;
				}
#endif
				break;
			}
			case JUL_KIND_ERROR:
				jul_release_part(&((JulError *)current)->message->object, &toFree);
				break;
		}
#ifdef JUL_CHECK_LEAKS
		current->referenceCount = JUL_FREED;
		jul_live_objects--;
#else
		jul_free_memory(current);
#endif
	}
}

static void jul_release_object(JulObject *object) {
	if (jul_drop_reference(object)) {
		jul_free_object(object);
	}
}

/*
 * Je Darstellung mit eigenem Speicher:
 * - retain: ein weiterer Verweis, er gehört dem Aufrufer
 * - release: gibt einen Verweis ab
 * - take: Der Verweis der Variable geht an den Aufrufer, sie ist danach leer.
 * - assign: Die Variable bekommt einen neuen Verweis und gibt ihren alten ab.
 * JUL_OWNED vor einer Variable gibt ihren Verweis ab, sobald das Programm ihren Block verlässt, auch mit goto und return.
 */
#define JUL_OWNED(name) __attribute__((cleanup(jul_leave_##name)))

#define JUL_DEFINE_REFERENCE(name, type, empty) \
	static type jul_take_##name(type *variable) { \
		type value = *variable; \
		*variable = empty; \
		return value; \
	} \
	static void jul_assign_##name(type *variable, type value) { \
		type old = *variable; \
		*variable = value; \
		jul_release_##name(old); \
	} \
	static void jul_leave_##name(type *variable) { \
		jul_release_##name(*variable); \
	}

#define JUL_DEFINE_OBJECT_REFERENCE(name, type) \
	static type *jul_retain_##name(type *value) { \
		jul_retain_object(&value->object); \
		return value; \
	} \
	static void jul_release_##name(type *value) { \
		if (value) { \
			jul_release_object(&value->object); \
		} \
	} \
	JUL_DEFINE_REFERENCE(name, type *, NULL)

JUL_DEFINE_OBJECT_REFERENCE(fraction, JulFraction)
JUL_DEFINE_OBJECT_REFERENCE(text, JulText)
JUL_DEFINE_OBJECT_REFERENCE(list, JulList)
JUL_DEFINE_OBJECT_REFERENCE(shape, JulShape)
JUL_DEFINE_OBJECT_REFERENCE(dictionary, JulDictionary)
JUL_DEFINE_OBJECT_REFERENCE(function, JulFunction)
JUL_DEFINE_OBJECT_REFERENCE(stream, JulStream)
JUL_DEFINE_OBJECT_REFERENCE(error, JulError)

static JulValue jul_retain_tagged(JulValue value) {
	if (jul_is_counted(value)) {
		jul_retain_object(value.value.object);
	}
	return value;
}

static void jul_release_tagged(JulValue value) {
	if (jul_is_counted(value)) {
		jul_release_object(value.value.object);
	}
}

JUL_DEFINE_REFERENCE(tagged, JulValue, (JulValue){ 0 })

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

/* So weit stellt ein Float jede ganze Zahl eindeutig dar. Eine größere ganze Zahl ist entweder ein Float oder ein Integer. */
#define JUL_MAX_SAFE_INTEGER INT64_C(9007199254740991)

static JulValue jul_tag_float(double value) {
	return fabs(value) <= (double)JUL_MAX_SAFE_INTEGER && (double)(int64_t)value == value
		? jul_tag_integer((int64_t)value)
		: (JulValue){ .tag = JUL_TAG_FLOAT, .value.floating = value };
}

static JulValue jul_tag_large_integer(JulLargeInteger *value) {
	return (JulValue){ .tag = JUL_TAG_LARGE_INTEGER, .value.largeInteger = value };
}

static JulValue jul_tag_fraction(JulFraction *value) {
	return (JulValue){ .tag = JUL_TAG_FRACTION, .value.fraction = value };
}

static JulValue jul_tag_text(JulText *value) {
	return (JulValue){ .tag = JUL_TAG_TEXT, .value.text = value };
}

static JulValue jul_tag_list(JulList *value) {
	return (JulValue){ .tag = JUL_TAG_LIST, .value.list = value };
}

static JulValue jul_tag_dictionary(JulDictionary *value) {
	return (JulValue){ .tag = JUL_TAG_DICTIONARY, .value.dictionary = value };
}

static JulValue jul_tag_function(JulFunction *value) {
	return (JulValue){ .tag = JUL_TAG_FUNCTION, .value.function = value };
}

static JulValue jul_tag_stream(JulStream *value) {
	return (JulValue){ .tag = JUL_TAG_STREAM, .value.stream = value };
}

static JulValue jul_tag_error(JulError *value) {
	return (JulValue){ .tag = JUL_TAG_ERROR, .value.error = value };
}

/* Ein Integer, der kein Float ist */
static bool jul_is_large_integer(JulValue value) {
	return value.tag == JUL_TAG_LARGE_INTEGER
		|| (value.tag == JUL_TAG_INTEGER
			&& (value.value.integer > JUL_MAX_SAFE_INTEGER || value.value.integer < -JUL_MAX_SAFE_INTEGER));
}

static bool jul_is_float(JulValue value) {
	return value.tag == JUL_TAG_FLOAT
		|| (value.tag == JUL_TAG_INTEGER && !jul_is_large_integer(value));
}

static bool jul_is_integer(JulValue value) {
	return value.tag == JUL_TAG_INTEGER || value.tag == JUL_TAG_LARGE_INTEGER;
}

/* Ein Integer oder ein Float, kein Bruch */
static bool jul_is_number(JulValue value) {
	return value.tag == JUL_TAG_INTEGER || value.tag == JUL_TAG_FLOAT || value.tag == JUL_TAG_LARGE_INTEGER;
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

static double jul_untag_float(JulValue value) {
	if (!jul_is_float(value)) {
		jul_unreachable();
	}
	return value.tag == JUL_TAG_FLOAT
		? value.value.floating
		: (double)value.value.integer;
}

static JulFraction *jul_untag_fraction(JulValue value) {
	jul_expect_tag(value, JUL_TAG_FRACTION);
	return value.value.fraction;
}

static JulText *jul_untag_text(JulValue value) {
	jul_expect_tag(value, JUL_TAG_TEXT);
	return value.value.text;
}

static JulList *jul_untag_list(JulValue value) {
	jul_expect_tag(value, JUL_TAG_LIST);
	return value.value.list;
}

static JulDictionary *jul_untag_dictionary(JulValue value) {
	jul_expect_tag(value, JUL_TAG_DICTIONARY);
	return value.value.dictionary;
}

static JulFunction *jul_untag_function(JulValue value) {
	jul_expect_tag(value, JUL_TAG_FUNCTION);
	return value.value.function;
}

static JulStream *jul_untag_stream(JulValue value) {
	jul_expect_tag(value, JUL_TAG_STREAM);
	return value.value.stream;
}

static JulError *jul_untag_error(JulValue value) {
	jul_expect_tag(value, JUL_TAG_ERROR);
	return value.value.error;
}

/* --- Integer --- */

/*
 * Integer ist in JUL unbeschränkt. Bis 64 Bit liegt er direkt im Wert, darüber ist er ein JulLargeInteger. Ist der Bereich laut Typ
 * kleiner, rechnet das Programm mit int64_t (emitter/c/value-representation.ts).
 */

/* Zahlen bis 64 Bit haben so viele Stellen zur Basis 2^32. */
#define JUL_SMALL_LENGTH 2

/* Der Betrag samt Vorzeichen, gleich für beide Formen */
typedef struct JulIntegerView {
	bool isNegative;
	int64_t length;
	const uint32_t *digits;
	/* Hierher verweist digits, wenn der Wert in 64 Bit passt. */
	uint32_t smallDigits[JUL_SMALL_LENGTH];
} JulIntegerView;

/* Ohne die Nullen an den höchsten Stellen */
static int64_t jul_trim_digits(const uint32_t *digits, int64_t length) {
	while (length > 0 && digits[length - 1] == 0) {
		length--;
	}
	return length;
}

static void jul_view_integer(JulValue value, JulIntegerView *view) {
	if (value.tag == JUL_TAG_LARGE_INTEGER) {
		view->isNegative = value.value.largeInteger->isNegative;
		view->length = value.value.largeInteger->length;
		view->digits = value.value.largeInteger->digits;
		return;
	}
	int64_t integer = jul_untag_integer(value);
	/* Ohne Vorzeichen gerechnet hat auch die kleinste Zahl einen Betrag. */
	uint64_t magnitude = integer < 0 ? 0 - (uint64_t)integer : (uint64_t)integer;
	view->isNegative = integer < 0;
	view->smallDigits[0] = (uint32_t)magnitude;
	view->smallDigits[1] = (uint32_t)(magnitude >> 32);
	view->digits = view->smallDigits;
	view->length = jul_trim_digits(view->smallDigits, JUL_SMALL_LENGTH);
}

static JulLargeInteger *jul_allocate_large_integer(bool isNegative, int64_t length) {
	JulLargeInteger *integer = jul_allocate(JUL_KIND_LARGE_INTEGER, sizeof(JulLargeInteger) + (size_t)length * sizeof(uint32_t));
	integer->isNegative = isNegative;
	integer->length = length;
	return integer;
}

/* Bringt das Ergebnis einer Rechnung in die Form, die sein Wert verlangt. Übernimmt integer. */
static JulValue jul_finish_integer(JulLargeInteger *integer) {
	integer->length = jul_trim_digits(integer->digits, integer->length);
	if (integer->length <= JUL_SMALL_LENGTH) {
		uint64_t magnitude = 0;
		for (int64_t index = integer->length - 1; index >= 0; index--) {
			magnitude = magnitude << 32 | integer->digits[index];
		}
		bool isNegative = integer->isNegative;
		if (magnitude <= (uint64_t)INT64_MAX + (isNegative ? 1 : 0)) {
			jul_release_object(&integer->object);
			return jul_tag_integer((int64_t)(isNegative ? 0 - magnitude : magnitude));
		}
	}
	return jul_tag_large_integer(integer);
}

static int jul_order_magnitudes(const JulIntegerView *first, const JulIntegerView *second) {
	if (first->length != second->length) {
		return first->length > second->length ? 1 : -1;
	}
	for (int64_t index = first->length - 1; index >= 0; index--) {
		if (first->digits[index] != second->digits[index]) {
			return first->digits[index] > second->digits[index] ? 1 : -1;
		}
	}
	return 0;
}

static __attribute__((noinline)) int jul_order_large_integers(JulValue first, JulValue second) {
	JulIntegerView firstView;
	JulIntegerView secondView;
	jul_view_integer(first, &firstView);
	jul_view_integer(second, &secondView);
	if (firstView.isNegative != secondView.isNegative) {
		return firstView.isNegative ? -1 : 1;
	}
	int order = jul_order_magnitudes(&firstView, &secondView);
	return firstView.isNegative ? -order : order;
}

/* Größer als 0, wenn first größer ist, 0 bei gleichen Zahlen */
static int jul_order_integers(JulValue first, JulValue second) {
	return first.tag == JUL_TAG_INTEGER && second.tag == JUL_TAG_INTEGER
		? (first.value.integer > second.value.integer) - (first.value.integer < second.value.integer)
		: jul_order_large_integers(first, second);
}

static JulValue jul_add_magnitudes(const JulIntegerView *first, const JulIntegerView *second, bool isNegative) {
	const JulIntegerView *longer = first->length >= second->length ? first : second;
	const JulIntegerView *shorter = longer == first ? second : first;
	JulLargeInteger *result = jul_allocate_large_integer(isNegative, longer->length + 1);
	uint64_t carry = 0;
	for (int64_t index = 0; index < longer->length; index++) {
		carry += (uint64_t)longer->digits[index] + (index < shorter->length ? shorter->digits[index] : 0);
		result->digits[index] = (uint32_t)carry;
		carry >>= 32;
	}
	result->digits[longer->length] = (uint32_t)carry;
	return jul_finish_integer(result);
}

/* larger ist mindestens so groß wie smaller. */
static JulValue jul_subtract_magnitudes(const JulIntegerView *larger, const JulIntegerView *smaller, bool isNegative) {
	JulLargeInteger *result = jul_allocate_large_integer(isNegative, larger->length);
	uint64_t borrow = 0;
	for (int64_t index = 0; index < larger->length; index++) {
		uint64_t difference = (uint64_t)larger->digits[index] - (index < smaller->length ? smaller->digits[index] : 0) - borrow;
		result->digits[index] = (uint32_t)difference;
		borrow = difference >> 63;
	}
	return jul_finish_integer(result);
}

/* Rechnungen mit Brüchen, siehe unten. */
static JulValue jul_add_fractions(JulValue first, JulValue second, bool isSubtraction);
static JulValue jul_multiply_fractions(JulValue first, JulValue second);

static bool jul_has_fraction(JulValue first, JulValue second) {
	return first.tag == JUL_TAG_FRACTION || second.tag == JUL_TAG_FRACTION;
}

static __attribute__((noinline)) JulValue jul_add_large(JulValue first, JulValue second, bool isSubtraction) {
	if (jul_has_fraction(first, second)) {
		return jul_add_fractions(first, second, isSubtraction);
	}
	JulIntegerView firstView;
	JulIntegerView secondView;
	jul_view_integer(first, &firstView);
	jul_view_integer(second, &secondView);
	bool isSecondNegative = secondView.isNegative != isSubtraction;
	if (firstView.isNegative == isSecondNegative) {
		return jul_add_magnitudes(&firstView, &secondView, isSecondNegative);
	}
	return jul_order_magnitudes(&firstView, &secondView) >= 0
		? jul_subtract_magnitudes(&firstView, &secondView, firstView.isNegative)
		: jul_subtract_magnitudes(&secondView, &firstView, isSecondNegative);
}

static JulValue jul_add(JulValue first, JulValue second) {
	int64_t result;
	return first.tag == JUL_TAG_INTEGER && second.tag == JUL_TAG_INTEGER
		&& !__builtin_add_overflow(first.value.integer, second.value.integer, &result)
		? jul_tag_integer(result)
		: jul_add_large(first, second, false);
}

static JulValue jul_subtract(JulValue first, JulValue second) {
	int64_t result;
	return first.tag == JUL_TAG_INTEGER && second.tag == JUL_TAG_INTEGER
		&& !__builtin_sub_overflow(first.value.integer, second.value.integer, &result)
		? jul_tag_integer(result)
		: jul_add_large(first, second, true);
}

static __attribute__((noinline)) JulValue jul_multiply_large(JulValue first, JulValue second) {
	if (jul_has_fraction(first, second)) {
		return jul_multiply_fractions(first, second);
	}
	JulIntegerView firstView;
	JulIntegerView secondView;
	jul_view_integer(first, &firstView);
	jul_view_integer(second, &secondView);
	JulLargeInteger *result = jul_allocate_large_integer(firstView.isNegative != secondView.isNegative, firstView.length + secondView.length);
	memset(result->digits, 0, (size_t)result->length * sizeof(uint32_t));
	for (int64_t firstIndex = 0; firstIndex < firstView.length; firstIndex++) {
		uint64_t carry = 0;
		for (int64_t secondIndex = 0; secondIndex < secondView.length; secondIndex++) {
			carry += (uint64_t)firstView.digits[firstIndex] * secondView.digits[secondIndex] + result->digits[firstIndex + secondIndex];
			result->digits[firstIndex + secondIndex] = (uint32_t)carry;
			carry >>= 32;
		}
		result->digits[firstIndex + secondView.length] = (uint32_t)carry;
	}
	return jul_finish_integer(result);
}

static JulValue jul_multiply(JulValue first, JulValue second) {
	int64_t result;
	return first.tag == JUL_TAG_INTEGER && second.tag == JUL_TAG_INTEGER
		&& !__builtin_mul_overflow(first.value.integer, second.value.integer, &result)
		? jul_tag_integer(result)
		: jul_multiply_large(first, second);
}

/* Teilt digits an Ort und Stelle und liefert den Rest. */
static uint32_t jul_divide_by_digit(uint32_t *digits, int64_t length, uint32_t divisor) {
	uint64_t rest = 0;
	for (int64_t index = length - 1; index >= 0; index--) {
		rest = rest << 32 | digits[index];
		digits[index] = (uint32_t)(rest / divisor);
		rest %= divisor;
	}
	return (uint32_t)rest;
}

/*
 * Der Rest der schriftlichen Division (Knuth, The Art of Computer Programming, Band 2, 4.3.1, Algorithmus D). rest enthält den Dividenden,
 * darüber eine Stelle mit 0, danach den Rest. Beide sind so weit verschoben, dass das höchste Bit des Divisors gesetzt ist. Er hat
 * mindestens zwei Stellen, der Dividend nicht weniger. quotientDigits bekommt restLength - divisorLength Stellen, NULL, wenn ihn niemand braucht.
 */
static void jul_reduce_digits(uint32_t *rest, int64_t restLength, const uint32_t *divisor, int64_t divisorLength, uint32_t *quotientDigits) {
	uint64_t highest = divisor[divisorLength - 1];
	uint64_t next = divisor[divisorLength - 2];
	for (int64_t offset = restLength - divisorLength - 1; offset >= 0; offset--) {
		uint32_t *part = &rest[offset];
		uint64_t top = (uint64_t)part[divisorLength] << 32 | part[divisorLength - 1];
		/* Die nächste Stelle des Quotienten, geschätzt aus den höchsten Stellen. Danach ist sie höchstens um 1 zu groß. */
		uint64_t quotient = top / highest;
		uint64_t remainder = top % highest;
		while (quotient > UINT32_MAX || quotient * next > (remainder << 32 | part[divisorLength - 2])) {
			quotient--;
			remainder += highest;
			if (remainder > UINT32_MAX) {
				break;
			}
		}
		uint64_t carry = 0;
		uint64_t borrow = 0;
		for (int64_t index = 0; index < divisorLength; index++) {
			carry += quotient * divisor[index];
			uint64_t difference = (uint64_t)part[index] - (uint32_t)carry - borrow;
			part[index] = (uint32_t)difference;
			borrow = difference >> 63;
			carry >>= 32;
		}
		/* Die höchste Stelle ist danach 0 und wird nicht mehr gelesen. */
		if (((uint64_t)part[divisorLength] - carry - borrow) >> 63) {
			/* Die Schätzung war um 1 zu groß. */
			quotient--;
			carry = 0;
			for (int64_t index = 0; index < divisorLength; index++) {
				carry += (uint64_t)part[index] + divisor[index];
				part[index] = (uint32_t)carry;
				carry >>= 32;
			}
		}
		if (quotientDigits) {
			quotientDigits[offset] = (uint32_t)quotient;
		}
	}
}

/* Schreibt source um shift Bits (0 bis 31) nach links verschoben nach target, mit einer Stelle mehr. */
static void jul_shift_digits(uint32_t *target, const uint32_t *source, int64_t length, int shift) {
	uint64_t carry = 0;
	for (int64_t index = 0; index < length; index++) {
		carry |= (uint64_t)source[index] << shift;
		target[index] = (uint32_t)carry;
		carry >>= 32;
	}
	target[length] = (uint32_t)carry;
}

/* Liefert den Rest. quotient bekommt den Quotienten, zur Null hin gerundet, NULL, wenn ihn niemand braucht. */
static __attribute__((noinline)) JulValue jul_divide_large(JulValue dividend, JulValue divisor, JulValue *quotient) {
	JulIntegerView dividendView;
	JulIntegerView divisorView;
	jul_view_integer(dividend, &dividendView);
	jul_view_integer(divisor, &divisorView);
	int64_t divisorLength = divisorView.length;
	if (jul_order_magnitudes(&dividendView, &divisorView) < 0) {
		if (quotient) {
			*quotient = jul_tag_integer(0);
		}
		return jul_retain_tagged(dividend);
	}
	bool isQuotientNegative = dividendView.isNegative != divisorView.isNegative;
	JulLargeInteger *rest = jul_allocate_large_integer(dividendView.isNegative, dividendView.length + 1);
	if (divisorLength == 1) {
		JulLargeInteger *digits = jul_allocate_large_integer(isQuotientNegative, dividendView.length);
		memcpy(digits->digits, dividendView.digits, (size_t)dividendView.length * sizeof(uint32_t));
		rest->digits[0] = jul_divide_by_digit(digits->digits, dividendView.length, divisorView.digits[0]);
		rest->length = 1;
		if (quotient) {
			*quotient = jul_finish_integer(digits);
		}
		else {
			jul_release_object(&digits->object);
		}
		return jul_finish_integer(rest);
	}
	JulLargeInteger *quotientDigits = quotient ? jul_allocate_large_integer(isQuotientNegative, rest->length - divisorLength) : NULL;
	int shift = __builtin_clz(divisorView.digits[divisorLength - 1]);
	uint32_t *shiftedDivisor = jul_allocate_bytes((size_t)(divisorLength + 1) * sizeof(uint32_t));
	jul_shift_digits(shiftedDivisor, divisorView.digits, divisorLength, shift);
	jul_shift_digits(rest->digits, dividendView.digits, dividendView.length, shift);
	jul_reduce_digits(rest->digits, rest->length, shiftedDivisor, divisorLength, quotient ? quotientDigits->digits : NULL);
	free(shiftedDivisor);
	if (quotient) {
		*quotient = jul_finish_integer(quotientDigits);
	}
	/* Der Rest ist kleiner als der Divisor. Zurück um shift Bits. */
	for (int64_t index = 0; index < divisorLength; index++) {
		uint64_t pair = (uint64_t)(index + 1 < divisorLength ? rest->digits[index + 1] : 0) << 32 | rest->digits[index];
		rest->digits[index] = (uint32_t)(pair >> shift);
	}
	rest->length = divisorLength;
	return jul_finish_integer(rest);
}

/* Das Vorzeichen folgt dem Dividenden. Bei -1 liefe die Division des Prozessors über, der Rest ist immer 0. */
static JulValue jul_modulo(JulValue dividend, JulValue divisor) {
	return dividend.tag == JUL_TAG_INTEGER && divisor.tag == JUL_TAG_INTEGER
		? jul_tag_integer(divisor.value.integer == -1 ? 0 : dividend.value.integer % divisor.value.integer)
		: jul_divide_large(dividend, divisor, NULL);
}

/* Zur Null hin gerundet */
static JulValue jul_get_quotient(JulValue dividend, JulValue divisor) {
	/* Nur der Quotient der kleinsten Zahl durch -1 passt nicht in 64 Bit. */
	if (dividend.tag == JUL_TAG_INTEGER && divisor.tag == JUL_TAG_INTEGER && divisor.value.integer != -1) {
		return jul_tag_integer(dividend.value.integer / divisor.value.integer);
	}
	JulValue quotient;
	jul_release_tagged(jul_divide_large(dividend, divisor, &quotient));
	return quotient;
}

static JulValue jul_max_integer(JulValue first, JulValue second) {
	return jul_retain_tagged(jul_order_integers(first, second) > 0 ? first : second);
}

/* Mindestens ein Operand, von links nach rechts verrechnet */
static JulValue jul_combine_numbers(JulValue (*combine)(JulValue first, JulValue second), int64_t count, const JulValue *integers) {
	JulValue result = jul_retain_tagged(integers[0]);
	for (int64_t index = 1; index < count; index++) {
		jul_assign_tagged(&result, combine(result, integers[index]));
	}
	return result;
}

/* Für Positionen und Anzahlen: Was nicht in 64 Bit passt, liegt hinter jedem Ende. */
static int64_t jul_clamp_integer(JulValue value) {
	return value.tag == JUL_TAG_LARGE_INTEGER
		? value.value.largeInteger->isNegative ? INT64_MIN : INT64_MAX
		: jul_untag_integer(value);
}

/* --- Bruch --- */

/* Der größte gemeinsame Teiler, positiv. Höchstens eine der beiden Zahlen ist 0. */
static JulValue jul_get_common_divisor(JulValue first, JulValue second) {
	JUL_OWNED(tagged) JulValue divisor = jul_retain_tagged(first);
	JUL_OWNED(tagged) JulValue rest = jul_retain_tagged(second);
	while (rest.tag != JUL_TAG_INTEGER || rest.value.integer != 0) {
		JulValue next = jul_modulo(divisor, rest);
		jul_assign_tagged(&divisor, jul_take_tagged(&rest));
		rest = next;
	}
	return jul_order_integers(divisor, jul_tag_integer(0)) < 0
		? jul_subtract(jul_tag_integer(0), divisor)
		: jul_take_tagged(&divisor);
}

/* Zähler durch Nenner, gekürzt. Geht es auf, ist es ein Integer. */
static JulValue jul_create_rational(JulValue numerator, JulValue denominator) {
	JUL_OWNED(tagged) JulValue divisor = jul_get_common_divisor(numerator, denominator);
	if (jul_order_integers(denominator, jul_tag_integer(0)) < 0) {
		/* Das Vorzeichen gehört in den Zähler. */
		jul_assign_tagged(&divisor, jul_subtract(jul_tag_integer(0), divisor));
	}
	JUL_OWNED(tagged) JulValue reducedNumerator = jul_get_quotient(numerator, divisor);
	JUL_OWNED(tagged) JulValue reducedDenominator = jul_get_quotient(denominator, divisor);
	if (reducedDenominator.tag == JUL_TAG_INTEGER && reducedDenominator.value.integer == 1) {
		return jul_take_tagged(&reducedNumerator);
	}
	JulFraction *fraction = jul_allocate(JUL_KIND_FRACTION, sizeof(JulFraction));
	fraction->numerator = jul_take_tagged(&reducedNumerator);
	fraction->denominator = jul_take_tagged(&reducedDenominator);
	return jul_tag_fraction(fraction);
}

/* Geliehen. Ein Integer ist sein eigener Zähler. */
static JulValue jul_get_numerator(JulValue rational) {
	return rational.tag == JUL_TAG_FRACTION
		? rational.value.fraction->numerator
		: rational;
}

static JulValue jul_get_denominator(JulValue rational) {
	return rational.tag == JUL_TAG_FRACTION
		? rational.value.fraction->denominator
		: jul_tag_integer(1);
}

static JulValue jul_add_fractions(JulValue first, JulValue second, bool isSubtraction) {
	JulValue firstDenominator = jul_get_denominator(first);
	JulValue secondDenominator = jul_get_denominator(second);
	JUL_OWNED(tagged) JulValue firstNumerator = jul_multiply(jul_get_numerator(first), secondDenominator);
	JUL_OWNED(tagged) JulValue secondNumerator = jul_multiply(jul_get_numerator(second), firstDenominator);
	JUL_OWNED(tagged) JulValue numerator = isSubtraction
		? jul_subtract(firstNumerator, secondNumerator)
		: jul_add(firstNumerator, secondNumerator);
	JUL_OWNED(tagged) JulValue denominator = jul_multiply(firstDenominator, secondDenominator);
	return jul_create_rational(numerator, denominator);
}

static JulValue jul_multiply_fractions(JulValue first, JulValue second) {
	JUL_OWNED(tagged) JulValue numerator = jul_multiply(jul_get_numerator(first), jul_get_numerator(second));
	JUL_OWNED(tagged) JulValue denominator = jul_multiply(jul_get_denominator(first), jul_get_denominator(second));
	return jul_create_rational(numerator, denominator);
}

/* Exakt */
static JulValue jul_divide(JulValue dividend, JulValue divisor) {
	JUL_OWNED(tagged) JulValue numerator = jul_multiply(jul_get_numerator(dividend), jul_get_denominator(divisor));
	JUL_OWNED(tagged) JulValue denominator = jul_multiply(jul_get_denominator(dividend), jul_get_numerator(divisor));
	return jul_create_rational(numerator, denominator);
}

/* Zur nächsten ganzen Zahl, die nicht kleiner ist */
static JulValue jul_round_up(JulValue value) {
	if (value.tag != JUL_TAG_FRACTION) {
		return jul_retain_tagged(value);
	}
	/* Ein Bruch geht nie auf. Zur Null hin gerundet ist ein negativer schon fertig. */
	JUL_OWNED(tagged) JulValue quotient = jul_get_quotient(value.value.fraction->numerator, value.value.fraction->denominator);
	return jul_order_integers(value.value.fraction->numerator, jul_tag_integer(0)) > 0
		? jul_add(quotient, jul_tag_integer(1))
		: jul_take_tagged(&quotient);
}

static int64_t jul_get_bit_length(JulValue integer) {
	JulIntegerView view;
	jul_view_integer(integer, &view);
	return view.length * 32 - (view.length ? __builtin_clz(view.digits[view.length - 1]) : 0);
}

/* integer * 2^bitCount */
static JulValue jul_shift_left(JulValue integer, int64_t bitCount) {
	JulIntegerView view;
	jul_view_integer(integer, &view);
	int64_t digitCount = bitCount / 32;
	JulLargeInteger *result = jul_allocate_large_integer(view.isNegative, view.length + digitCount + 1);
	memset(result->digits, 0, (size_t)digitCount * sizeof(uint32_t));
	jul_shift_digits(&result->digits[digitCount], view.digits, view.length, (int)(bitCount % 32));
	return jul_finish_integer(result);
}

/* Der nächste Float, in der Mitte zwischen zweien der gerade. Unendlich, wenn der Betrag zu groß ist. */
static double jul_integer_to_float(JulValue value) {
	if (value.tag == JUL_TAG_INTEGER) {
		return (double)value.value.integer;
	}
	JulIntegerView view;
	jul_view_integer(value, &view);
	/* Die höchsten 64 Bit, mehr als ein Float hat. Vom Rest zählt nur, ob er 0 ist, das steht im niedrigsten Bit. */
	int zeroCount = __builtin_clz(view.digits[view.length - 1]);
	uint64_t highest = 0;
	bool isInexact = false;
	int bitCount = 0;
	for (int64_t index = view.length - 1; index >= 0; index--) {
		uint32_t digit = view.digits[index];
		int digitBits = index == view.length - 1 ? 32 - zeroCount : 32;
		int usedBits = digitBits < 64 - bitCount ? digitBits : 64 - bitCount;
		if (usedBits > 0) {
			highest = highest << usedBits | digit >> (digitBits - usedBits);
			bitCount += usedBits;
		}
		isInexact = isInexact || (usedBits < 32 && (digit & (UINT32_MAX >> usedBits >> (32 - digitBits))) != 0);
	}
	int64_t exponent = view.length * 32 - zeroCount - bitCount;
	/* Ab 2^1024 ist der Betrag für jeden Float zu groß. */
	double magnitude = ldexp((double)(highest | (isInexact ? 1 : 0)), exponent > 2000 ? 2000 : (int)exponent);
	return view.isNegative ? -magnitude : magnitude;
}

static bool jul_is_safe_integer(JulValue value) {
	return value.tag == JUL_TAG_INTEGER && !jul_is_large_integer(value);
}

/* Wie jul_integer_to_float, auch für Brüche */
static double jul_rational_to_float(JulValue value) {
	if (value.tag != JUL_TAG_FRACTION) {
		return jul_integer_to_float(value);
	}
	JulValue numerator = value.value.fraction->numerator;
	JulValue denominator = value.value.fraction->denominator;
	if (jul_is_safe_integer(numerator) && jul_is_safe_integer(denominator)) {
		/* Beide sind exakte Floats, gerundet wird nur der Quotient. */
		return (double)numerator.value.integer / (double)denominator.value.integer;
	}
	/*
	 * Mit einer Zweierpotenz so skalieren, dass der ganzzahlige Quotient mindestens 63 Bit hat, mehr als ein Float. Die kleinsten
	 * Floats haben weniger Bits, ihr letzter Schritt ist 2^-1074: Ein Bit dahinter genügt zum Runden. Mehr rundete zweimal.
	 */
	int64_t shift = 64 + jul_get_bit_length(denominator) - jul_get_bit_length(numerator);
	if (shift > 1075) {
		shift = 1075;
	}
	JUL_OWNED(tagged) JulValue scaledNumerator = jul_shift_left(numerator, shift > 0 ? shift : 0);
	JUL_OWNED(tagged) JulValue scaledDenominator = jul_shift_left(denominator, shift < 0 ? -shift : 0);
	JUL_OWNED(tagged) JulValue quotient = jul_get_quotient(scaledNumerator, scaledDenominator);
	/* Vom Rest zählt nur, dass es ihn gibt, das steht in einem weiteren Bit. */
	JUL_OWNED(tagged) JulValue rest = jul_modulo(scaledNumerator, scaledDenominator);
	int64_t sticky = rest.tag == JUL_TAG_INTEGER && rest.value.integer == 0 ? 0
		: jul_order_integers(numerator, jul_tag_integer(0)) < 0 ? -1
		: 1;
	JUL_OWNED(tagged) JulValue doubled = jul_shift_left(quotient, 1);
	JUL_OWNED(tagged) JulValue roundable = jul_add(doubled, jul_tag_integer(sticky));
	/* Ab 2^1024 ist der Betrag für jeden Float zu groß. */
	return ldexp(jul_integer_to_float(roundable), shift < -2000 ? 2000 : (int)-(shift + 1));
}

/* Exakt. Der Betrag ist mindestens 2^63, value also ganzzahlig. */
static JulValue jul_whole_float_to_integer(double value) {
	int exponent;
	/* Ein Float hat 53 Bit. */
	uint64_t mantissa = (uint64_t)ldexp(frexp(fabs(value), &exponent), DBL_MANT_DIG);
	int shift = exponent - DBL_MANT_DIG;
	uint32_t digits[JUL_SMALL_LENGTH] = { (uint32_t)mantissa, (uint32_t)(mantissa >> 32) };
	JulLargeInteger *result = jul_allocate_large_integer(value < 0, shift / 32 + JUL_SMALL_LENGTH + 1);
	memset(result->digits, 0, (size_t)result->length * sizeof(uint32_t));
	jul_shift_digits(&result->digits[shift / 32], digits, JUL_SMALL_LENGTH, shift % 32);
	return jul_finish_integer(result);
}

/* --- Text --- */

/* Nach den Bytes steht wie bei einem Literal immer ein NUL, C-Bibliotheken lesen bytes als C-Text. */
static JulText *jul_allocate_text(int64_t byteLength) {
	JulText *text = jul_allocate(JUL_KIND_TEXT, sizeof(JulText) + (size_t)byteLength + 1);
	text->byteLength = byteLength;
	text->bytes[byteLength] = '\0';
	return text;
}

static bool jul_texts_equal(const JulText *first, const JulText *second) {
	return first == second
		|| (first->byteLength == second->byteLength
			&& memcmp(first->bytes, second->bytes, (size_t)first->byteLength) == 0);
}

/* Nach Codepoints. UTF-8 ordnet seine Bytes genauso. */
static int jul_order_texts(const JulText *first, const JulText *second) {
	int64_t commonLength = first->byteLength < second->byteLength ? first->byteLength : second->byteLength;
	int difference = memcmp(first->bytes, second->bytes, (size_t)commonLength);
	return difference != 0
		? difference
		: (first->byteLength > second->byteLength) - (first->byteLength < second->byteLength);
}

#define JUL_NUMBER_TEXT_SIZE 40
/* So viele Ziffern genügen für jeden Float. */
#define JUL_MAX_FLOAT_DIGITS 17

/* Der nächste Wert mit so vielen Ziffern, als Ziffern und Zehnerpotenz: 0.d1d2… * 10^exponent. false: Er liest sich als anderer Float. */
static bool jul_try_digits(double value, int count, char *digits, int *exponent) {
	char text[JUL_NUMBER_TEXT_SIZE];
	snprintf(text, sizeof(text), "%.*e", count - 1, value);
	bool isExact = strtod(text, NULL) == value;
	digits[0] = text[0];
	/* Hinter der ersten Ziffer steht ein Punkt, wenn weitere folgen. */
	memcpy(&digits[1], &text[2], (size_t)(count - 1));
	digits[count] = 0;
	*exponent = atoi(strchr(text, 'e') + 1) + 1;
	return isExact;
}

/*
 * Bei einer Zweierpotenz liegt der nächstkleinere Float näher als der nächstgrößere: Der nächste Wert mit so vielen Ziffern kann dann
 * danebenliegen, obwohl der darüber passt.
 */
static bool jul_try_next_digits(double value, int count, char *digits, int *exponent) {
	int unused;
	if (frexp(value, &unused) != 0.5) {
		return false;
	}
	int index = count - 1;
	while (index >= 0 && digits[index] == '9') {
		digits[index--] = '0';
	}
	if (index < 0) {
		digits[0] = '1';
		*exponent += 1;
	}
	else {
		digits[index]++;
	}
	char text[JUL_NUMBER_TEXT_SIZE];
	snprintf(text, sizeof(text), "0.%se%d", digits, *exponent);
	return strtod(text, NULL) == value;
}

/* Wie in JavaScript: so wenige Ziffern, wie nötig sind, um den Float wieder zu lesen, ab 1e21 und unter 1e-6 mit Exponent */
static int64_t jul_print_float(double value, char *buffer) {
	if (value == 0) {
		buffer[0] = '0';
		return 1;
	}
	char digits[JUL_MAX_FLOAT_DIGITS + 1];
	int exponent;
	char *end = buffer;
	if (value < 0) {
		*end++ = '-';
		value = -value;
	}
	/* Bis DBL_DIG Ziffern sind eindeutig: Passt es mit DBL_DIG, bleiben nach dem Kürzen der Nullen die wenigsten. Winzige Zahlen haben weniger. */
	int count = value < DBL_MIN ? 1 : DBL_DIG;
	while (!jul_try_digits(value, count, digits, &exponent)
		&& !jul_try_next_digits(value, count, digits, &exponent)
		&& count < JUL_MAX_FLOAT_DIGITS) {
		count++;
	}
	while (count > 1 && digits[count - 1] == '0') {
		count--;
	}
	if (exponent > 21 || exponent <= -6) {
		*end++ = digits[0];
		if (count > 1) {
			*end++ = '.';
			memcpy(end, &digits[1], (size_t)(count - 1));
			end += count - 1;
		}
		end += sprintf(end, "e%+d", exponent - 1);
		return end - buffer;
	}
	if (exponent <= 0) {
		*end++ = '0';
		*end++ = '.';
		for (int index = exponent; index < 0; index++) {
			*end++ = '0';
		}
	}
	for (int index = 0; index < count || index < exponent; index++) {
		if (index > 0 && index == exponent) {
			*end++ = '.';
		}
		*end++ = index < count ? digits[index] : '0';
	}
	return end - buffer;
}

/* So viele Dezimalziffern passen in eine Stelle zur Basis 2^32. */
#define JUL_CHUNK_DIGITS 9
#define JUL_CHUNK_BASE 1000000000

/* Der Text gehört dem Aufrufer. */
static JulText *jul_large_integer_to_text(const JulLargeInteger *value) {
	size_t size = (size_t)value->length * sizeof(uint32_t);
	uint32_t *rest = jul_allocate_bytes(size);
	memcpy(rest, value->digits, size);
	/* Eine Stelle hat weniger als 10 Dezimalziffern. Geschrieben wird von hinten. */
	int64_t capacity = value->length * 10 + JUL_CHUNK_DIGITS + 1;
	char *buffer = jul_allocate_bytes((size_t)capacity);
	int64_t start = capacity;
	int64_t length = value->length;
	while (length > 0) {
		uint32_t chunk = jul_divide_by_digit(rest, length, JUL_CHUNK_BASE);
		length = jul_trim_digits(rest, length);
		for (int index = 0; index < JUL_CHUNK_DIGITS && (length > 0 || chunk > 0); index++) {
			buffer[--start] = (char)('0' + chunk % 10);
			chunk /= 10;
		}
	}
	if (value->isNegative) {
		buffer[--start] = '-';
	}
	JulText *text = jul_allocate_text(capacity - start);
	memcpy(text->bytes, &buffer[start], (size_t)(capacity - start));
	free(buffer);
	free(rest);
	return text;
}

static JulText *jul_integer_to_text(JulValue value) {
	if (value.tag == JUL_TAG_LARGE_INTEGER) {
		return jul_large_integer_to_text(value.value.largeInteger);
	}
	char buffer[JUL_NUMBER_TEXT_SIZE];
	int length = snprintf(buffer, sizeof(buffer), "%" PRId64, jul_untag_integer(value));
	JulText *text = jul_allocate_text(length);
	memcpy(text->bytes, buffer, (size_t)length);
	return text;
}

/* Wie oft sich value durch factor teilen lässt. value ist danach der Rest der Zerlegung. */
static int64_t jul_remove_factor(JulValue *value, int64_t factor) {
	int64_t count = 0;
	while (true) {
		JUL_OWNED(tagged) JulValue rest = jul_modulo(*value, jul_tag_integer(factor));
		if (rest.value.integer != 0) {
			return count;
		}
		jul_assign_tagged(value, jul_get_quotient(*value, jul_tag_integer(factor)));
		count++;
	}
}

/* Ist denominator 2^twoCount * 5^fiveCount? Nur dann ist der gekürzte Bruch eine Dezimalzahl. */
static bool jul_get_decimal_factors(JulValue denominator, int64_t *twoCount, int64_t *fiveCount) {
	JUL_OWNED(tagged) JulValue rest = jul_retain_tagged(denominator);
	*twoCount = jul_remove_factor(&rest, 2);
	*fiveCount = jul_remove_factor(&rest, 5);
	return rest.tag == JUL_TAG_INTEGER && rest.value.integer == 1;
}

static bool jul_is_decimal(JulValue value) {
	int64_t twoCount;
	int64_t fiveCount;
	return value.tag == JUL_TAG_FRACTION
		&& jul_get_decimal_factors(value.value.fraction->denominator, &twoCount, &fiveCount);
}

/* Als Literal: 0.5, wenn der Bruch eine Dezimalzahl ist, sonst 1/3 */
static JulText *jul_fraction_to_text(const JulFraction *fraction) {
	JulValue numerator = fraction->numerator;
	JulValue denominator = fraction->denominator;
	int64_t twoCount;
	int64_t fiveCount;
	if (!jul_get_decimal_factors(denominator, &twoCount, &fiveCount)) {
		JUL_OWNED(text) JulText *numeratorText = jul_integer_to_text(numerator);
		JUL_OWNED(text) JulText *denominatorText = jul_integer_to_text(denominator);
		JulText *text = jul_allocate_text(numeratorText->byteLength + 1 + denominatorText->byteLength);
		memcpy(text->bytes, numeratorText->bytes, (size_t)numeratorText->byteLength);
		text->bytes[numeratorText->byteLength] = '/';
		memcpy(&text->bytes[numeratorText->byteLength + 1], denominatorText->bytes, (size_t)denominatorText->byteLength);
		return text;
	}
	/* Was dem Nenner zur Zehnerpotenz fehlt, kommt in den Zähler. */
	int64_t decimalPlaces = twoCount > fiveCount ? twoCount : fiveCount;
	JulValue missingFactor = jul_tag_integer(twoCount > fiveCount ? 5 : 2);
	JUL_OWNED(tagged) JulValue digits = jul_retain_tagged(numerator);
	for (int64_t count = twoCount < fiveCount ? twoCount : fiveCount; count < decimalPlaces; count++) {
		jul_assign_tagged(&digits, jul_multiply(digits, missingFactor));
	}
	JUL_OWNED(text) JulText *digitsText = jul_integer_to_text(digits);
	bool isNegative = digitsText->bytes[0] == '-';
	const char *source = &digitsText->bytes[isNegative ? 1 : 0];
	int64_t digitCount = digitsText->byteLength - (isNegative ? 1 : 0);
	/* Vor dem Punkt steht mindestens eine Stelle. */
	int64_t zeroCount = digitCount > decimalPlaces ? 0 : decimalPlaces + 1 - digitCount;
	int64_t wholeCount = digitCount + zeroCount - decimalPlaces;
	JulText *text = jul_allocate_text(digitsText->byteLength + zeroCount + 1);
	char *end = text->bytes;
	if (isNegative) {
		*end++ = '-';
	}
	for (int64_t index = 0; index < digitCount + zeroCount; index++) {
		if (index == wholeCount) {
			*end++ = '.';
		}
		*end++ = index < zeroCount ? '0' : source[index - zeroCount];
	}
	return text;
}

/* Eine Zahl, deren Text beliebig lang sein kann */
static bool jul_is_long_number(JulValue value) {
	return value.tag == JUL_TAG_LARGE_INTEGER || value.tag == JUL_TAG_FRACTION;
}

static JulText *jul_long_number_to_text(JulValue value) {
	return value.tag == JUL_TAG_FRACTION
		? jul_fraction_to_text(value.value.fraction)
		: jul_integer_to_text(value);
}

/* Die Bytes eines Texts oder einer Zahl bis 64 Bit. buffer hat JUL_NUMBER_TEXT_SIZE Bytes. */
static const char *jul_get_bytes(JulValue part, char *buffer, int64_t *byteLength) {
	if (part.tag == JUL_TAG_INTEGER) {
		*byteLength = snprintf(buffer, JUL_NUMBER_TEXT_SIZE, "%" PRId64, part.value.integer);
		return buffer;
	}
	if (part.tag == JUL_TAG_FLOAT) {
		*byteLength = jul_print_float(part.value.floating, buffer);
		return buffer;
	}
	JulText *text = jul_untag_text(part);
	*byteLength = text->byteLength;
	return text->bytes;
}

static JulText *jul_join_texts(const JulValue *parts, int64_t count, const JulText *separator);

/* Dasselbe mit großen Integern und Brüchen. Ihre Länge steht erst fest, wenn der Text da ist. */
static __attribute__((noinline)) JulText *jul_join_long_numbers(const JulValue *parts, int64_t count, const JulText *separator) {
	JulValue *texts = jul_allocate_bytes((size_t)count * sizeof(JulValue));
	for (int64_t index = 0; index < count; index++) {
		texts[index] = jul_is_long_number(parts[index])
			? jul_tag_text(jul_long_number_to_text(parts[index]))
			: jul_retain_tagged(parts[index]);
	}
	JulText *result = jul_join_texts(texts, count, separator);
	for (int64_t index = 0; index < count; index++) {
		jul_release_tagged(texts[index]);
	}
	free(texts);
	return result;
}

static JulText *jul_join_texts(const JulValue *parts, int64_t count, const JulText *separator) {
	for (int64_t index = 0; index < count; index++) {
		if (jul_is_long_number(parts[index])) {
			return jul_join_long_numbers(parts, count, separator);
		}
	}
	char buffer[JUL_NUMBER_TEXT_SIZE];
	int64_t separatorLength = separator ? separator->byteLength : 0;
	int64_t byteLength = count > 1 ? (count - 1) * separatorLength : 0;
	int64_t partLength;
	for (int64_t index = 0; index < count; index++) {
		jul_get_bytes(parts[index], buffer, &partLength);
		byteLength += partLength;
	}
	JulText *result = jul_allocate_text(byteLength);
	char *end = result->bytes;
	for (int64_t index = 0; index < count; index++) {
		if (index > 0 && separator) {
			memcpy(end, separator->bytes, (size_t)separatorLength);
			end += separatorLength;
		}
		const char *bytes = jul_get_bytes(parts[index], buffer, &partLength);
		memcpy(end, bytes, (size_t)partLength);
		end += partLength;
	}
	return result;
}

JUL_TEXT_LITERAL(jul_less, 4, "less");
JUL_TEXT_LITERAL(jul_equal, 5, "equal");
JUL_TEXT_LITERAL(jul_greater, 7, "greater");

static JulText *jul_compare_ordinal(const JulText *first, const JulText *second) {
	int order = jul_order_texts(first, second);
	return order < 0 ? JUL_TEXT(jul_less)
		: order > 0 ? JUL_TEXT(jul_greater)
		: JUL_TEXT(jul_equal);
}

static JulText *jul_combine_texts(JulValue texts, JulValue separator) {
	JulText *separatorText = separator.tag == JUL_TAG_EMPTY ? NULL : jul_untag_text(separator);
	return texts.tag == JUL_TAG_EMPTY
		? jul_allocate_text(0)
		: jul_join_texts(jul_untag_list(texts)->elements, texts.value.list->length, separatorText);
}

/* --- Error --- */

/* Übernimmt message. */
static JulError *jul_create_error(JulText *message) {
	JulError *error = jul_allocate(JUL_KIND_ERROR, sizeof(JulError));
	error->message = message;
	return error;
}

JUL_TEXT_LITERAL(jul_message, 7, "message");
JUL_TEXT_LITERAL(jul_float_overflow, 15, "Float overflow.");
JUL_TEXT_LITERAL(jul_invalid_number, 15, "Invalid number.");
JUL_TEXT_LITERAL(jul_invalid_integer, 16, "Invalid integer.");

/* --- Float --- */

/* Das Ergebnis einer Rechnung, die überlaufen kann. Aus einem nicht endlichen Zwischenergebnis wird nie wieder ein endliches. */
static JulValue jul_check_float(double value) {
	return isfinite(value)
		? jul_tag_float(value)
		: jul_tag_error(jul_create_error(JUL_TEXT(jul_float_overflow)));
}

static double jul_max_float(double first, double second) {
	return first > second ? first : second;
}

/* rounding: "down", "up", "towardZero" oder "nearest", bei .5 weg von der Null */
static JulValue jul_float_to_integer(double value, const JulText *rounding) {
	double rounded;
	switch (rounding->bytes[0]) {
		case 'd': rounded = floor(value); break;
		case 'u': rounded = ceil(value); break;
		case 't': rounded = trunc(value); break;
		case 'n': rounded = round(value); break;
		default: jul_unreachable();
	}
	/* 2^63 ist die erste Zahl, die nicht mehr passt, -2^63 passt noch. */
	return rounded >= 0x1p63 || rounded < -0x1p63
		? jul_whole_float_to_integer(rounded)
		: jul_tag_integer((int64_t)rounded);
}

/* Die Länge des Leerraums am Anfang, wie String.trim in JavaScript ihn versteht */
static int64_t jul_measure_space(const char *bytes, int64_t length) {
	static const char *const spaces[] = {
		" ", "\t", "\n", "\v", "\f", "\r", "\302\240", "\341\232\200", "\342\200\200", "\342\200\201", "\342\200\202", "\342\200\203",
		"\342\200\204", "\342\200\205", "\342\200\206", "\342\200\207", "\342\200\210", "\342\200\211", "\342\200\212", "\342\200\250",
		"\342\200\251", "\342\200\257", "\342\201\237", "\343\200\200", "\357\273\277"
	};
	for (size_t index = 0; index < sizeof(spaces) / sizeof(*spaces); index++) {
		int64_t spaceLength = (int64_t)strlen(spaces[index]);
		if (spaceLength <= length && memcmp(bytes, spaces[index], (size_t)spaceLength) == 0) {
			return spaceLength;
		}
	}
	return 0;
}

static int64_t jul_skip_digits(const char *text, int64_t position) {
	while (text[position] >= '0' && text[position] <= '9') {
		position++;
	}
	return position;
}

/* Eine Zahl im Dezimalformat: 1, -1.5, .5, 5., 1e3. text endet mit 0. */
static bool jul_is_decimal_number(const char *text, int64_t length) {
	int64_t start = text[0] == '-' || text[0] == '+' ? 1 : 0;
	int64_t position = jul_skip_digits(text, start);
	int64_t digitCount = position - start;
	if (text[position] == '.') {
		int64_t fractionStart = position + 1;
		position = jul_skip_digits(text, fractionStart);
		digitCount += position - fractionStart;
	}
	if (digitCount == 0) {
		return false;
	}
	if (text[position] == 'e' || text[position] == 'E') {
		int64_t exponentStart = position + 1;
		if (text[exponentStart] == '-' || text[exponentStart] == '+') {
			exponentStart++;
		}
		position = jul_skip_digits(text, exponentStart);
		if (position == exponentStart) {
			return false;
		}
	}
	return position == length;
}

/* 0x1F, 0o17 oder 0b101, ohne Vorzeichen. bitCount: so viele Bits hat eine Ziffer. NAN, wenn es keine solche Zahl ist */
static double jul_parse_prefixed(const char *text, int64_t length, int bitCount) {
	uint64_t value = 0;
	int shift = 0;
	bool isInexact = false;
	for (int64_t position = 2; position < length; position++) {
		char byte = text[position];
		int digit = byte >= '0' && byte <= '9' ? byte - '0'
			: byte >= 'a' && byte <= 'f' ? byte - 'a' + 10
			: byte >= 'A' && byte <= 'F' ? byte - 'A' + 10
			: 16;
		if (digit >= 1 << bitCount) {
			return NAN;
		}
		for (int bit = bitCount - 1; bit >= 0; bit--) {
			if (value >> 63) {
				/* Mehr Stellen, als ein Float hat. Für das Runden zählt nur noch, ob dort etwas anderes als 0 steht. */
				isInexact = isInexact || (digit >> bit & 1);
				shift += shift < 2000 ? 1 : 0;
			}
			else {
				value = value << 1 | (uint64_t)(digit >> bit & 1);
			}
		}
	}
	return length > 2
		? ldexp((double)(value | (isInexact ? 1 : 0)), shift)
		: NAN;
}

/* Liest dasselbe wie JavaScript mit +text. */
static JulValue jul_parse_float(const JulText *text) {
	const char *start = text->bytes;
	int64_t length = text->byteLength;
	for (int64_t space = jul_measure_space(start, length); space > 0; space = jul_measure_space(start, length)) {
		start += space;
		length -= space;
	}
	/* Leerraum am Ende: Ab hier folgt nur noch solcher. */
	int64_t end = 0;
	for (int64_t position = 0; position < length;) {
		int64_t space = jul_measure_space(&start[position], length - position);
		position += space ? space : 1;
		end = space ? end : position;
	}
	char *copy = jul_allocate_bytes((size_t)end + 1);
	memcpy(copy, start, (size_t)end);
	copy[end] = 0;
	double value = NAN;
	char prefix = end > 1 && copy[0] == '0' ? copy[1] : 0;
	int bitCount = prefix == 'x' || prefix == 'X' ? 4
		: prefix == 'o' || prefix == 'O' ? 3
		: prefix == 'b' || prefix == 'B' ? 1
		: 0;
	if (bitCount) {
		value = jul_parse_prefixed(copy, end, bitCount);
	}
	else if (jul_is_decimal_number(copy, end)) {
		value = strtod(copy, NULL);
	}
	free(copy);
	return isfinite(value)
		? jul_tag_float(value)
		: jul_tag_error(jul_create_error(JUL_TEXT(jul_invalid_number)));
}

/* Der Integer aus mindestens einer Dezimalziffer */
static JulValue jul_read_digits(bool isNegative, const char *digits, int64_t digitCount) {
	/* Je 9 Dezimalziffern höchstens eine Stelle zur Basis 2^32 */
	JulLargeInteger *result = jul_allocate_large_integer(isNegative, digitCount / JUL_CHUNK_DIGITS + 1);
	int64_t length = 0;
	/* Der erste Teil ist kürzer, wenn die Länge nicht aufgeht. */
	int64_t chunkEnd = (digitCount - 1) % JUL_CHUNK_DIGITS + 1;
	for (int64_t index = 0; index < digitCount; chunkEnd += JUL_CHUNK_DIGITS) {
		uint64_t carry = 0;
		for (; index < chunkEnd; index++) {
			carry = carry * 10 + (uint64_t)(digits[index] - '0');
		}
		for (int64_t position = 0; position < length; position++) {
			carry += (uint64_t)result->digits[position] * JUL_CHUNK_BASE;
			result->digits[position] = (uint32_t)carry;
			carry >>= 32;
		}
		if (carry) {
			result->digits[length++] = (uint32_t)carry;
		}
	}
	result->length = length;
	return jul_finish_integer(result);
}

/* Ein optionales Minus, dann nur Ziffern */
static JulValue jul_parse_integer(const JulText *text) {
	bool isNegative = text->byteLength > 0 && text->bytes[0] == '-';
	int64_t start = isNegative ? 1 : 0;
	bool isValid = text->byteLength > start;
	for (int64_t index = start; index < text->byteLength && isValid; index++) {
		isValid = text->bytes[index] >= '0' && text->bytes[index] <= '9';
	}
	if (!isValid) {
		return jul_tag_error(jul_create_error(JUL_TEXT(jul_invalid_integer)));
	}
	return jul_read_digits(isNegative, &text->bytes[start], text->byteLength - start);
}

/* --- Liste --- */

static JulList *jul_allocate_list(int64_t length) {
	JulList *list = jul_allocate(JUL_KIND_LIST, sizeof(JulList) + (size_t)length * sizeof(JulValue));
	list->length = length;
	return list;
}

static JulList *jul_create_list(int64_t length, const JulValue *elements) {
	JulList *list = jul_allocate_list(length);
	memcpy(list->elements, elements, (size_t)length * sizeof(JulValue));
	return list;
}

static void jul_leave_builder(JulListBuilder *builder) {
	jul_release_list(builder->list);
}

static void jul_append(JulListBuilder *builder, JulValue element) {
	JulList *list = builder->list;
	int64_t length = list ? list->length : 0;
	if (length == builder->capacity) {
		int64_t capacity = length ? length * 2 : 4;
		size_t size = sizeof(JulList) + (size_t)capacity * sizeof(JulValue);
		if (list && list->object.sizeClass == 0) {
			/* Nur der Aufbau kennt die Liste, sie darf umziehen. */
			jul_count_allocation(size);
			list = realloc(list, size);
			if (!list) {
				jul_abort_with("out of memory");
			}
		}
		else {
			JulList *larger = jul_allocate(JUL_KIND_LIST, size);
			larger->length = length;
			if (list) {
				memcpy(larger->elements, list->elements, (size_t)length * sizeof(JulValue));
				/* Die Elemente gehören jetzt der größeren Liste. */
				list->length = 0;
				jul_release_list(list);
			}
			list = larger;
		}
		builder->list = list;
		builder->capacity = capacity;
	}
	list->elements[length] = element;
	list->length = length + 1;
}

/* Empty hat keine Elemente. */
static int64_t jul_length(JulValue values) {
	return values.tag == JUL_TAG_EMPTY
		? 0
		: jul_untag_list(values)->length;
}

static void jul_append_all(JulListBuilder *builder, JulValue values) {
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		jul_append(builder, jul_retain_tagged(values.value.list->elements[index]));
	}
}

/* Der Aufbau ist danach leer. */
static JulValue jul_finish_list(JulListBuilder *builder) {
	JulList *list = jul_take_list(&builder->list);
	builder->capacity = 0;
	return list
		? jul_tag_list(list)
		: jul_tag_empty(JUL_EMPTY);
}

/* index ist 1-basiert, außerhalb der Liste ist das Ergebnis Empty. */
static JulValue jul_get_element(JulValue values, int64_t index) {
	return index >= 1 && index <= jul_length(values)
		? values.value.list->elements[index - 1]
		: jul_tag_empty(JUL_EMPTY);
}

static JulList *jul_set_element(JulList *values, int64_t index, JulValue value) {
	if (index < 1 || index > values->length) {
		/* Das schließt der Typ von index aus. */
		jul_unreachable();
	}
	JulList *result = jul_create_list(values->length, values->elements);
	for (int64_t position = 0; position < result->length; position++) {
		jul_retain_tagged(result->elements[position]);
	}
	jul_assign_tagged(&result->elements[index - 1], value);
	return result;
}

/* Von start bis end, beide 1-basiert und eingeschlossen. Was außerhalb der Liste liegt, fehlt. */
static JulValue jul_get_range(JulValue values, int64_t start, int64_t end) {
	int64_t length = jul_length(values);
	int64_t first = start < 1 ? 1 : start;
	int64_t last = end > length ? length : end;
	if (first > last) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulList *result = jul_create_list(last - first + 1, &values.value.list->elements[first - 1]);
	for (int64_t index = 0; index < result->length; index++) {
		jul_retain_tagged(result->elements[index]);
	}
	return jul_tag_list(result);
}

static JulValue jul_slice(JulValue values, int64_t start, JulValue end) {
	return jul_get_range(values, start, end.tag == JUL_TAG_EMPTY ? INT64_MAX : jul_clamp_integer(end));
}

static JulValue jul_flatten(JulValue values) {
	JulListBuilder builder = { 0 };
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		jul_append_all(&builder, values.value.list->elements[index]);
	}
	return jul_finish_list(&builder);
}

static JulValue jul_range(JulValue start, JulValue end) {
	if (jul_order_integers(start, end) > 0) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulValue difference = jul_subtract(end, start);
	int64_t maxLength = (INT64_MAX - (int64_t)sizeof(JulList)) / (int64_t)sizeof(JulValue);
	if (difference.tag != JUL_TAG_INTEGER || difference.value.integer >= maxLength) {
		jul_abort_with("out of memory");
	}
	JulList *list = jul_allocate_list(difference.value.integer + 1);
	for (int64_t index = 0; index < list->length; index++) {
		list->elements[index] = jul_add(start, jul_tag_integer(index));
	}
	return jul_tag_list(list);
}

/* --- Dictionary --- */

static JulDictionary *jul_allocate_dictionary(JulShape *shape) {
	JulDictionary *dictionary = jul_allocate(JUL_KIND_DICTIONARY, sizeof(JulDictionary) + (size_t)shape->length * sizeof(JulValue));
	dictionary->shape = shape;
	return dictionary;
}

static JulDictionary *jul_create_dictionary(JulShape *shape, const JulValue *values) {
	JulDictionary *dictionary = jul_allocate_dictionary(shape);
	memcpy(dictionary->values, values, (size_t)shape->length * sizeof(JulValue));
	return dictionary;
}

/* Die Stelle eines Schlüssels, -1, wenn er fehlt */
static int64_t jul_find_key(JulText *const *keys, int64_t length, const JulText *key) {
	/* Meist kommen beide aus dem Quellcode und sind dann dasselbe Objekt. */
	for (int64_t index = 0; index < length; index++) {
		if (keys[index] == key) {
			return index;
		}
	}
	for (int64_t index = 0; index < length; index++) {
		if (jul_texts_equal(keys[index], key)) {
			return index;
		}
	}
	return -1;
}

/* NULL, wenn der Schlüssel fehlt oder value kein Dictionary ist */
static const JulValue *jul_find_field(JulValue value, const JulText *key) {
	if (value.tag != JUL_TAG_DICTIONARY) {
		return NULL;
	}
	const JulDictionary *dictionary = value.value.dictionary;
	int64_t index = jul_find_key(dictionary->shape->keys, dictionary->shape->length, key);
	return index < 0
		? NULL
		: &dictionary->values[index];
}

JUL_TEXT_LITERAL(jul_numerator, 9, "numerator");
JUL_TEXT_LITERAL(jul_denominator, 11, "denominator");

/* Ein fehlendes Feld ist Empty. Auch ein Error und ein Bruch haben Felder. */
static JulValue jul_get_field(JulValue dictionary, const JulText *key) {
	if (dictionary.tag == JUL_TAG_ERROR && jul_texts_equal(key, JUL_TEXT(jul_message))) {
		return jul_tag_text(dictionary.value.error->message);
	}
	if (dictionary.tag == JUL_TAG_FRACTION) {
		return jul_texts_equal(key, JUL_TEXT(jul_numerator)) ? dictionary.value.fraction->numerator
			: jul_texts_equal(key, JUL_TEXT(jul_denominator)) ? dictionary.value.fraction->denominator
			: jul_tag_empty(JUL_EMPTY);
	}
	const JulValue *field = jul_find_field(dictionary, key);
	return field
		? *field
		: jul_tag_empty(JUL_EMPTY);
}

/* index ist 1-basiert und zählt bei einer Liste, key bei einem Dictionary. */
static JulValue jul_destructure(JulValue value, int64_t index, const JulText *key) {
	return value.tag == JUL_TAG_LIST
		? jul_get_element(value, index)
		: jul_get_field(value, key);
}

/*
 * Die Argumente ab einer Stelle (1-basiert) als Liste, Empty ohne weitere. In einem Dictionary stehen sie unter dem Namen des
 * Parameters. Das Ergebnis gehört dem Aufrufer.
 */
static JulValue jul_get_rest_argument(JulValue arguments, int64_t start, const JulText *key) {
	return arguments.tag == JUL_TAG_LIST
		? jul_get_range(arguments, start, INT64_MAX)
		: jul_retain_tagged(jul_get_field(arguments, key));
}

/* Ein Dictionary im Aufbau */
typedef struct JulDictionaryBuilder {
	JulShape *shape;
	JulValue *values;
	/* Wo ein Schlüssel steht, plus 1. 0 ist frei. NULL bei wenigen Feldern, dort ist die Suche der Reihe nach schneller. */
	int64_t *positions;
	/* Die Anzahl der Plätze in positions minus 1, die Anzahl ist eine Zweierpotenz. */
	uint64_t positionMask;
} JulDictionaryBuilder;

#define JUL_MAX_SEARCHED_FIELDS 16

/* capacity: So viele Felder kommen höchstens dazu. */
static JulDictionaryBuilder jul_start_dictionary(int64_t capacity) {
	JulDictionaryBuilder builder = { 0 };
	builder.shape = jul_allocate(JUL_KIND_SHAPE, sizeof(JulShape) + (size_t)capacity * sizeof(JulText *));
	builder.shape->length = 0;
	builder.values = jul_allocate_bytes((size_t)(capacity ? capacity : 1) * sizeof(JulValue));
	if (capacity > JUL_MAX_SEARCHED_FIELDS) {
		uint64_t placeCount = JUL_MAX_SEARCHED_FIELDS;
		while (placeCount < (uint64_t)capacity * 2) {
			placeCount *= 2;
		}
		builder.positions = calloc((size_t)placeCount, sizeof(int64_t));
		if (!builder.positions) {
			jul_abort_with("out of memory");
		}
		builder.positionMask = placeCount - 1;
	}
	return builder;
}

/* FNV-1a */
static uint64_t jul_hash_text(const JulText *text) {
	uint64_t hash = UINT64_C(14695981039346656037);
	for (int64_t index = 0; index < text->byteLength; index++) {
		hash = (hash ^ (unsigned char)text->bytes[index]) * UINT64_C(1099511628211);
	}
	return hash;
}

/* Die Stelle eines Schlüssels. Fehlt er, die nächste freie, dort steht er danach. */
static int64_t jul_reserve_builder_key(JulDictionaryBuilder *builder, const JulText *key) {
	const JulShape *shape = builder->shape;
	if (!builder->positions) {
		int64_t index = jul_find_key(shape->keys, shape->length, key);
		return index < 0 ? shape->length : index;
	}
	uint64_t place = jul_hash_text(key) & builder->positionMask;
	while (builder->positions[place]) {
		int64_t index = builder->positions[place] - 1;
		if (jul_texts_equal(shape->keys[index], key)) {
			return index;
		}
		place = (place + 1) & builder->positionMask;
	}
	builder->positions[place] = shape->length + 1;
	return shape->length;
}

/* Ein schon vorhandenes Feld behält seinen Platz. key ist geliehen. */
static void jul_set_builder_field(JulDictionaryBuilder *builder, JulText *key, JulValue value) {
	JulShape *shape = builder->shape;
	int64_t index = jul_reserve_builder_key(builder, key);
	if (index < shape->length) {
		jul_assign_tagged(&builder->values[index], value);
		return;
	}
	shape->keys[shape->length] = jul_retain_text(key);
	builder->values[shape->length] = value;
	shape->length++;
}

static int64_t jul_count_fields(JulValue dictionary) {
	return dictionary.tag == JUL_TAG_EMPTY
		? 0
		: jul_untag_dictionary(dictionary)->shape->length;
}

static void jul_set_builder_fields(JulDictionaryBuilder *builder, JulValue dictionary) {
	int64_t length = jul_count_fields(dictionary);
	for (int64_t index = 0; index < length; index++) {
		jul_set_builder_field(builder, dictionary.value.dictionary->shape->keys[index], jul_retain_tagged(dictionary.value.dictionary->values[index]));
	}
}

static JulDictionary *jul_finish_dictionary(JulDictionaryBuilder *builder) {
	JulDictionary *dictionary = jul_create_dictionary(builder->shape, builder->values);
	free(builder->values);
	free(builder->positions);
	return dictionary;
}

/* Ein Teil eines Dictionary-Literals: ein Feld, oder ohne Schlüssel die Felder eines ganzen Dictionary */
typedef struct JulField {
	JulText *key;
	JulValue value;
} JulField;

/* base: worauf die Felder folgen, NULL ohne. base und die Werte gehören danach dem Ergebnis. */
static JulDictionary *jul_build_fields(JulDictionary *base, int64_t count, const JulField *fields) {
	int64_t capacity = base ? base->shape->length : 0;
	for (int64_t index = 0; index < count; index++) {
		capacity += fields[index].key ? 1 : jul_count_fields(fields[index].value);
	}
	JulDictionaryBuilder builder = jul_start_dictionary(capacity);
	if (base) {
		jul_set_builder_fields(&builder, jul_tag_dictionary(base));
		jul_release_dictionary(base);
	}
	for (int64_t index = 0; index < count; index++) {
		if (fields[index].key) {
			jul_set_builder_field(&builder, fields[index].key, fields[index].value);
		}
		else {
			jul_set_builder_fields(&builder, fields[index].value);
			jul_release_tagged(fields[index].value);
		}
	}
	return jul_finish_dictionary(&builder);
}

static JulDictionary *jul_copy_dictionary(const JulDictionary *source) {
	JulDictionary *copy = jul_create_dictionary(jul_retain_shape(source->shape), source->values);
	for (int64_t index = 0; index < copy->shape->length; index++) {
		jul_retain_tagged(copy->values[index]);
	}
	return copy;
}

/* Ersetzt die Felder von target durch die aus source. false, sobald target eines nicht hat, die bis dahin sind schon ersetzt. */
static bool jul_replace_fields(JulDictionary *target, JulValue source) {
	int64_t length = jul_count_fields(source);
	for (int64_t index = 0; index < length; index++) {
		const JulDictionary *dictionary = source.value.dictionary;
		int64_t place = jul_find_key(target->shape->keys, target->shape->length, dictionary->shape->keys[index]);
		if (place < 0) {
			return false;
		}
		jul_assign_tagged(&target->values[place], jul_retain_tagged(dictionary->values[index]));
	}
	return true;
}

/*
 * Meist ist das ein Record mit neuen Werten für ein paar Felder ([...state turn = 2]): Das Ergebnis hat dann dieselben Schlüssel
 * und teilt sich die Form mit dem ersten Teil. Erst ab einem Schlüssel, den es dort nicht gibt, entsteht eine neue.
 */
static JulDictionary *jul_combine_fields(int64_t count, const JulField *fields) {
	if (count == 0 || fields[0].key || fields[0].value.tag == JUL_TAG_EMPTY) {
		return jul_build_fields(NULL, count, fields);
	}
	JulDictionary *result = jul_copy_dictionary(jul_untag_dictionary(fields[0].value));
	jul_release_tagged(fields[0].value);
	for (int64_t index = 1; index < count; index++) {
		if (fields[index].key) {
			int64_t place = jul_find_key(result->shape->keys, result->shape->length, fields[index].key);
			if (place < 0) {
				return jul_build_fields(result, count - index, &fields[index]);
			}
			jul_assign_tagged(&result->values[place], fields[index].value);
		}
		else {
			if (!jul_replace_fields(result, fields[index].value)) {
				return jul_build_fields(result, count - index, &fields[index]);
			}
			jul_release_tagged(fields[index].value);
		}
	}
	return result;
}

static JulDictionary *jul_set_field(JulValue dictionary, JulText *key, JulValue value) {
	return jul_combine_fields(2, (JulField[]){ { NULL, jul_retain_tagged(dictionary) }, { key, value } });
}

static JulValue jul_remove_field(JulValue dictionary, const JulText *key) {
	int64_t length = jul_count_fields(dictionary);
	if (!jul_find_field(dictionary, key)) {
		return jul_retain_tagged(dictionary);
	}
	if (length == 1) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulDictionaryBuilder builder = jul_start_dictionary(length - 1);
	const JulDictionary *old = dictionary.value.dictionary;
	for (int64_t index = 0; index < length; index++) {
		if (!jul_texts_equal(old->shape->keys[index], key)) {
			jul_set_builder_field(&builder, old->shape->keys[index], jul_retain_tagged(old->values[index]));
		}
	}
	return jul_tag_dictionary(jul_finish_dictionary(&builder));
}

typedef struct JulKeyPosition {
	JulText *key;
	int64_t index;
} JulKeyPosition;

static int jul_order_keys(const void *first, const void *second) {
	return jul_order_texts(((const JulKeyPosition *)first)->key, ((const JulKeyPosition *)second)->key);
}

/* Die Felder nach ihren Schlüsseln geordnet, in dieser Reihenfolge laufen alle Funktionen über ein Dictionary. Der Aufrufer gibt sie frei. */
static JulKeyPosition *jul_sort_fields(const JulDictionary *dictionary) {
	int64_t length = dictionary->shape->length;
	JulKeyPosition *positions = jul_allocate_bytes((size_t)(length ? length : 1) * sizeof(JulKeyPosition));
	for (int64_t index = 0; index < length; index++) {
		positions[index] = (JulKeyPosition){ dictionary->shape->keys[index], index };
	}
	qsort(positions, (size_t)length, sizeof(JulKeyPosition), jul_order_keys);
	return positions;
}

static JulValue jul_to_list(JulValue dictionary) {
	int64_t length = jul_count_fields(dictionary);
	if (length == 0) {
		return jul_tag_empty(JUL_EMPTY);
	}
	const JulDictionary *source = dictionary.value.dictionary;
	JulKeyPosition *positions = jul_sort_fields(source);
	JulList *list = jul_allocate_list(length);
	for (int64_t index = 0; index < length; index++) {
		list->elements[index] = jul_retain_tagged(source->values[positions[index].index]);
	}
	free(positions);
	return jul_tag_list(list);
}

/* Nur Spreads: Der erste, der nicht Empty ist, bestimmt, ob eine Liste oder ein Dictionary entsteht. Übernimmt die Teile. */
static JulValue jul_combine(int64_t count, const JulValue *parts) {
	JulTag tag = JUL_TAG_EMPTY;
	for (int64_t index = 0; index < count && tag == JUL_TAG_EMPTY; index++) {
		tag = parts[index].tag;
	}
	JulValue result = { 0 };
	if (tag == JUL_TAG_DICTIONARY) {
		int64_t capacity = 0;
		for (int64_t index = 0; index < count; index++) {
			capacity += jul_count_fields(parts[index]);
		}
		JulDictionaryBuilder builder = jul_start_dictionary(capacity);
		for (int64_t index = 0; index < count; index++) {
			jul_set_builder_fields(&builder, parts[index]);
		}
		result = jul_tag_dictionary(jul_finish_dictionary(&builder));
	}
	else {
		JulListBuilder builder = { 0 };
		for (int64_t index = 0; index < count; index++) {
			jul_append_all(&builder, parts[index]);
		}
		result = jul_finish_list(&builder);
	}
	for (int64_t index = 0; index < count; index++) {
		jul_release_tagged(parts[index]);
	}
	return result;
}

/* --- Funktion --- */

/* Übernimmt die Kopien. */
static JulFunction *jul_create_function(JulCode code, int64_t captureCount, const JulValue *captures) {
	JulFunction *function = jul_allocate(JUL_KIND_FUNCTION, sizeof(JulFunction) + (size_t)captureCount * sizeof(JulValue));
	function->code = code;
	function->captureCount = captureCount;
	if (captureCount) {
		memcpy(function->captures, captures, (size_t)captureCount * sizeof(JulValue));
	}
	return function;
}

/* Für .c-Dateien: code findet state über jul_get_state(self). */
static JulFunction *jul_create_stateful_function(JulCode code, void *state, void (*freeState)(void *state)) {
	JulStatefulFunction *function = jul_allocate(JUL_KIND_STATEFUL_FUNCTION, sizeof(JulStatefulFunction));
	function->code = code;
	function->captureCount = 0;
	function->state = state;
	function->freeState = freeState;
	return (JulFunction *)function;
}

static void *jul_get_state(const JulFunction *self) {
	return ((const JulStatefulFunction *)self)->state;
}

static JulValue jul_call(JulFunction *function, int64_t count, const JulValue *arguments) {
	return function->code(function, count, arguments);
}

/* arguments: eine Liste oder Empty */
static JulValue jul_call_with(JulFunction *function, JulValue arguments) {
	int64_t count = jul_length(arguments);
	return jul_call(function, count, count ? arguments.value.list->elements : NULL);
}

/* Im Code einer Funktion: das Argument an einer Stelle (0-basiert), geliehen. Ein weggelassenes ist Empty. */
static JulValue jul_get_argument(int64_t count, const JulValue *arguments, int64_t index) {
	return index < count
		? arguments[index]
		: jul_tag_empty(JUL_EMPTY);
}

/* Die Argumente ab einer Stelle (0-basiert) als Liste */
static JulValue jul_get_rest(int64_t count, const JulValue *arguments, int64_t start) {
	if (start >= count) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulList *rest = jul_create_list(count - start, &arguments[start]);
	for (int64_t index = 0; index < rest->length; index++) {
		jul_retain_tagged(rest->elements[index]);
	}
	return jul_tag_list(rest);
}

/* --- Listenfunktionen mit Callback. Ist der Callback ein Funktionsliteral, übersetzt der Compiler die meisten stattdessen als Schleife. --- */

/* Der Callback für das Element an index (0-basiert). Er bekommt auch dessen Position, 1-basiert. */
static JulValue jul_call_for_element(JulFunction *callback, JulValue values, int64_t index) {
	return jul_call(callback, 2, (JulValue[]){ values.value.list->elements[index], jul_tag_integer(index + 1) });
}

static JulValue jul_map(JulValue values, JulFunction *transform) {
	int64_t length = jul_length(values);
	if (length == 0) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulList *result = jul_allocate_list(length);
	for (int64_t index = 0; index < length; index++) {
		result->elements[index] = jul_call_for_element(transform, values, index);
	}
	return jul_tag_list(result);
}

static JulValue jul_filter(JulValue values, JulFunction *predicate) {
	JulListBuilder builder = { 0 };
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		if (jul_untag_boolean(jul_call_for_element(predicate, values, index))) {
			jul_append(&builder, jul_retain_tagged(values.value.list->elements[index]));
		}
	}
	return jul_finish_list(&builder);
}

static JulValue jul_filter_map(JulValue values, JulFunction *transform) {
	JulListBuilder builder = { 0 };
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		JulValue mapped = jul_call_for_element(transform, values, index);
		if (mapped.tag != JUL_TAG_EMPTY) {
			jul_append(&builder, mapped);
		}
	}
	return jul_finish_list(&builder);
}

/* Die Stelle des ersten Elements, für das predicate expected liefert, -1 ohne Treffer */
static int64_t jul_search(JulValue values, JulFunction *predicate, bool expected) {
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		if (jul_untag_boolean(jul_call_for_element(predicate, values, index)) == expected) {
			return index;
		}
	}
	return -1;
}

static int64_t jul_search_last(JulValue values, JulFunction *predicate) {
	for (int64_t index = jul_length(values) - 1; index >= 0; index--) {
		if (jul_untag_boolean(jul_call_for_element(predicate, values, index))) {
			return index;
		}
	}
	return -1;
}

static JulValue jul_position_to_index(int64_t position) {
	return position < 0
		? jul_tag_empty(JUL_EMPTY)
		: jul_tag_integer(position + 1);
}

static JulValue jul_find_first(JulValue values, JulFunction *predicate) {
	return jul_retain_tagged(jul_get_element(values, jul_search(values, predicate, true) + 1));
}

static JulValue jul_find_first_index(JulValue values, JulFunction *predicate) {
	return jul_position_to_index(jul_search(values, predicate, true));
}

static JulValue jul_find_last(JulValue values, JulFunction *predicate) {
	return jul_retain_tagged(jul_get_element(values, jul_search_last(values, predicate) + 1));
}

static JulValue jul_find_last_index(JulValue values, JulFunction *predicate) {
	return jul_position_to_index(jul_search_last(values, predicate));
}

static bool jul_exists(JulValue values, JulFunction *predicate) {
	return jul_search(values, predicate, true) >= 0;
}

static bool jul_all(JulValue values, JulFunction *predicate) {
	return jul_search(values, predicate, false) < 0;
}

static JulEmpty jul_for_each(JulValue values, JulFunction *callback) {
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		jul_release_tagged(jul_call_for_element(callback, values, index));
	}
	return JUL_EMPTY;
}

static JulEmpty jul_repeat(int64_t count, JulFunction *callback) {
	for (int64_t index = 0; index < count; index++) {
		jul_release_tagged(jul_call(callback, 1, (JulValue[]){ jul_tag_integer(index + 1) }));
	}
	return JUL_EMPTY;
}

/* Übernimmt den Startwert. */
static JulValue jul_aggregate(JulValue values, JulValue accumulator, JulFunction *callback) {
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		JulValue next = jul_call(callback, 3, (JulValue[]){ accumulator, values.value.list->elements[index], jul_tag_integer(index + 1) });
		jul_assign_tagged(&accumulator, next);
	}
	return accumulator;
}

/* compare liefert ein Ordering. */
static bool jul_is_less(JulFunction *compare, JulValue first, JulValue second) {
	JulText *order = jul_untag_text(jul_call(compare, 2, (JulValue[]){ first, second }));
	bool isLess = jul_texts_equal(order, JUL_TEXT(jul_less));
	jul_release_text(order);
	return isLess;
}

/*
 * Mischt je zwei sortierte Abschnitte, von Länge 1 an. Gleiche Elemente behalten ihre Reihenfolge. Gefragt wird wie in V8, ob das
 * hintere kleiner ist: So kommt auch bei einem compare, das immer dasselbe liefert, in beiden Zielen dasselbe heraus.
 */
static JulValue jul_sort(JulValue values, JulFunction *compare) {
	int64_t length = jul_length(values);
	if (length < 2) {
		return jul_retain_tagged(values);
	}
	JulList *result = jul_create_list(length, values.value.list->elements);
	JulValue *source = result->elements;
	JulValue *buffer = jul_allocate_bytes((size_t)length * sizeof(JulValue));
	JulValue *target = buffer;
	for (int64_t width = 1; width < length; width *= 2) {
		for (int64_t start = 0; start < length; start += width * 2) {
			int64_t middle = start + width < length ? start + width : length;
			int64_t end = middle + width < length ? middle + width : length;
			int64_t left = start;
			int64_t right = middle;
			for (int64_t index = start; index < end; index++) {
				bool takesRight = left == middle || (right < end && jul_is_less(compare, source[right], source[left]));
				target[index] = takesRight ? source[right++] : source[left++];
			}
		}
		JulValue *sorted = target;
		target = source;
		source = sorted;
	}
	if (source != result->elements) {
		memcpy(result->elements, source, (size_t)length * sizeof(JulValue));
	}
	free(buffer);
	for (int64_t index = 0; index < length; index++) {
		jul_retain_tagged(result->elements[index]);
	}
	return jul_tag_list(result);
}

static JulValue jul_to_dictionary(JulValue values, JulFunction *getKey, JulFunction *getValue) {
	int64_t length = jul_length(values);
	if (length == 0) {
		return jul_tag_empty(JUL_EMPTY);
	}
	JulDictionaryBuilder builder = jul_start_dictionary(length);
	for (int64_t index = 0; index < length; index++) {
		JulText *key = jul_untag_text(jul_call_for_element(getKey, values, index));
		jul_set_builder_field(&builder, key, jul_call_for_element(getValue, values, index));
		jul_release_text(key);
	}
	return jul_tag_dictionary(jul_finish_dictionary(&builder));
}

/* --- Dictionary-Funktionen mit Callback, er bekommt Wert und Schlüssel --- */

static JulValue jul_call_for_field(JulFunction *callback, const JulDictionary *dictionary, JulKeyPosition field) {
	return jul_call(callback, 2, (JulValue[]){ dictionary->values[field.index], jul_tag_text(field.key) });
}

static JulValue jul_map_dictionary(JulValue dictionary, JulFunction *transform) {
	int64_t length = jul_count_fields(dictionary);
	if (length == 0) {
		return jul_retain_tagged(dictionary);
	}
	const JulDictionary *source = dictionary.value.dictionary;
	JulKeyPosition *fields = jul_sort_fields(source);
	bool isSorted = true;
	for (int64_t index = 0; index < length; index++) {
		isSorted = isSorted && fields[index].index == index;
	}
	JulShape *shape;
	if (isSorted) {
		shape = jul_retain_shape(source->shape);
	}
	else {
		shape = jul_allocate(JUL_KIND_SHAPE, sizeof(JulShape) + (size_t)length * sizeof(JulText *));
		shape->length = length;
		for (int64_t index = 0; index < length; index++) {
			shape->keys[index] = jul_retain_text(fields[index].key);
		}
	}
	JulDictionary *result = jul_allocate_dictionary(shape);
	for (int64_t index = 0; index < length; index++) {
		result->values[index] = jul_call_for_field(transform, source, fields[index]);
	}
	free(fields);
	return jul_tag_dictionary(result);
}

/* Das erste Feld, für das predicate true liefert. false ohne Treffer */
static bool jul_search_field(JulValue dictionary, JulFunction *predicate, JulKeyPosition *found) {
	int64_t length = jul_count_fields(dictionary);
	if (length == 0) {
		return false;
	}
	const JulDictionary *source = dictionary.value.dictionary;
	JulKeyPosition *fields = jul_sort_fields(source);
	bool isFound = false;
	for (int64_t index = 0; index < length && !isFound; index++) {
		*found = fields[index];
		isFound = jul_untag_boolean(jul_call_for_field(predicate, source, *found));
	}
	free(fields);
	return isFound;
}

static JulValue jul_find_field_where(JulValue dictionary, JulFunction *predicate) {
	JulKeyPosition found;
	return jul_search_field(dictionary, predicate, &found)
		? jul_retain_tagged(dictionary.value.dictionary->values[found.index])
		: jul_tag_empty(JUL_EMPTY);
}

static JulValue jul_find_key_where(JulValue dictionary, JulFunction *predicate) {
	JulKeyPosition found;
	return jul_search_field(dictionary, predicate, &found)
		? jul_tag_text(jul_retain_text(found.key))
		: jul_tag_empty(JUL_EMPTY);
}

/* --- Any --- */

static bool jul_values_equal(JulValue first, JulValue second);

static bool jul_lists_equal(const JulList *first, const JulList *second) {
	if (first == second) {
		return true;
	}
	if (first->length != second->length) {
		return false;
	}
	for (int64_t index = 0; index < first->length; index++) {
		if (!jul_values_equal(first->elements[index], second->elements[index])) {
			return false;
		}
	}
	return true;
}

/* Die Reihenfolge der Felder zählt nicht. */
static bool jul_dictionaries_equal(const JulDictionary *first, const JulDictionary *second) {
	if (first == second) {
		return true;
	}
	const JulShape *shape = first->shape;
	bool isSameShape = shape == second->shape;
	if (shape->length != second->shape->length) {
		return false;
	}
	for (int64_t index = 0; index < shape->length; index++) {
		int64_t otherIndex = isSameShape
			? index
			: jul_find_key(second->shape->keys, shape->length, shape->keys[index]);
		if (otherIndex < 0 || !jul_values_equal(first->values[index], second->values[otherIndex])) {
			return false;
		}
	}
	return true;
}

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
		case JUL_TAG_FLOAT:
			return first.value.floating == second.value.floating;
		case JUL_TAG_LARGE_INTEGER:
			return jul_order_integers(first, second) == 0;
		case JUL_TAG_FRACTION:
			/* Beide sind gekürzt. */
			return jul_order_integers(first.value.fraction->numerator, second.value.fraction->numerator) == 0
				&& jul_order_integers(first.value.fraction->denominator, second.value.fraction->denominator) == 0;
		case JUL_TAG_TEXT:
			return jul_texts_equal(first.value.text, second.value.text);
		case JUL_TAG_LIST:
			return jul_lists_equal(first.value.list, second.value.list);
		case JUL_TAG_DICTIONARY:
			return jul_dictionaries_equal(first.value.dictionary, second.value.dictionary);
		case JUL_TAG_FUNCTION:
			/* Ob zwei Funktionen dasselbe tun, lässt sich nicht feststellen. */
			return first.value.function == second.value.function;
		case JUL_TAG_STREAM:
			return first.value.stream == second.value.stream;
		case JUL_TAG_ERROR:
			return jul_texts_equal(first.value.error->message, second.value.error->message);
	}
	jul_unreachable();
}

/* --- Ausgabe --- */

/* Ein Text im Aufbau */
typedef struct JulTextBuilder {
	char *bytes;
	int64_t length;
	int64_t capacity;
} JulTextBuilder;

static void jul_add_bytes(JulTextBuilder *builder, const char *bytes, int64_t length) {
	if (length == 0) {
		/* memcpy verlangt auch dann gültige Adressen. */
		return;
	}
	if (builder->length + length > builder->capacity) {
		builder->capacity = (builder->length + length) * 2;
		builder->bytes = realloc(builder->bytes, (size_t)builder->capacity);
		if (!builder->bytes) {
			jul_abort_with("out of memory");
		}
	}
	memcpy(&builder->bytes[builder->length], bytes, (size_t)length);
	builder->length += length;
}

static void jul_add_characters(JulTextBuilder *builder, const char *characters) {
	jul_add_bytes(builder, characters, (int64_t)strlen(characters));
}

static void jul_add_text(JulTextBuilder *builder, const JulText *text) {
	jul_add_bytes(builder, text->bytes, text->byteLength);
}

/* Der Aufbau ist danach leer. */
static JulText *jul_finish_text(JulTextBuilder *builder) {
	JulText *text = jul_allocate_text(builder->length);
	if (builder->length > 0) {
		memcpy(text->bytes, builder->bytes, (size_t)builder->length);
	}
	free(builder->bytes);
	*builder = (JulTextBuilder){ 0 };
	return text;
}

static bool jul_contains(const JulText *text, char character) {
	return memchr(text->bytes, character, (size_t)text->byteLength) != NULL;
}

/* Ein Text innerhalb eines anderen Werts, in dem Anführungszeichen, das er nicht enthält */
static void jul_add_quoted(JulTextBuilder *builder, const JulText *text) {
	char quote = !jul_contains(text, '\'') ? '\''
		: !jul_contains(text, '"') ? '"'
		: !jul_contains(text, '`') ? '`'
		: '\'';
	jul_add_bytes(builder, &quote, 1);
	for (int64_t index = 0; index < text->byteLength; index++) {
		unsigned char byte = (unsigned char)text->bytes[index];
		switch (byte) {
			case '\b': jul_add_characters(builder, "\\b"); break;
			case '\t': jul_add_characters(builder, "\\t"); break;
			case '\n': jul_add_characters(builder, "\\n"); break;
			case '\f': jul_add_characters(builder, "\\f"); break;
			case '\r': jul_add_characters(builder, "\\r"); break;
			case '\\': jul_add_characters(builder, "\\\\"); break;
			default:
				if (byte == (unsigned char)quote) {
					jul_add_characters(builder, "\\");
					jul_add_bytes(builder, &text->bytes[index], 1);
				}
				else if (byte < 0x20 || byte == 0x7F) {
					char buffer[8];
					snprintf(buffer, sizeof(buffer), "\\x%02X", byte);
					jul_add_characters(builder, buffer);
				}
				else {
					jul_add_bytes(builder, &text->bytes[index], 1);
				}
		}
	}
	jul_add_bytes(builder, &quote, 1);
}

static bool jul_is_name(const JulText *key) {
	for (int64_t index = 0; index < key->byteLength; index++) {
		char byte = key->bytes[index];
		bool isLetter = (byte >= 'a' && byte <= 'z') || (byte >= 'A' && byte <= 'Z') || byte == '_';
		if (!isLetter && !(index > 0 && byte >= '0' && byte <= '9')) {
			return false;
		}
	}
	return key->byteLength > 0;
}

/* Ein Wert, wie log ihn zeigt */
static void jul_add_value(JulTextBuilder *builder, JulValue value, bool isNested) {
	switch (value.tag) {
		case JUL_TAG_EMPTY:
			jul_add_characters(builder, "undefined");
			break;
		case JUL_TAG_BOOLEAN:
			jul_add_characters(builder, value.value.boolean ? "true" : "false");
			break;
		case JUL_TAG_INTEGER:
		case JUL_TAG_FLOAT: {
			char buffer[JUL_NUMBER_TEXT_SIZE];
			int64_t length;
			const char *bytes = jul_get_bytes(value, buffer, &length);
			jul_add_bytes(builder, bytes, length);
			if (jul_is_large_integer(value)) {
				jul_add_characters(builder, "n");
			}
			break;
		}
		case JUL_TAG_LARGE_INTEGER:
		case JUL_TAG_FRACTION: {
			JulText *text = jul_long_number_to_text(value);
			jul_add_text(builder, text);
			if (value.tag == JUL_TAG_LARGE_INTEGER) {
				jul_add_characters(builder, "n");
			}
			jul_release_text(text);
			break;
		}
		case JUL_TAG_TEXT:
			if (isNested) {
				jul_add_quoted(builder, value.value.text);
			}
			else {
				jul_add_text(builder, value.value.text);
			}
			break;
		case JUL_TAG_LIST:
			for (int64_t index = 0; index < value.value.list->length; index++) {
				jul_add_characters(builder, index ? ", " : "[ ");
				jul_add_value(builder, value.value.list->elements[index], true);
			}
			jul_add_characters(builder, " ]");
			break;
		case JUL_TAG_DICTIONARY: {
			const JulDictionary *dictionary = value.value.dictionary;
			for (int64_t index = 0; index < dictionary->shape->length; index++) {
				const JulText *key = dictionary->shape->keys[index];
				jul_add_characters(builder, index ? ", " : "{ ");
				if (jul_is_name(key)) {
					jul_add_text(builder, key);
				}
				else {
					jul_add_quoted(builder, key);
				}
				jul_add_characters(builder, ": ");
				jul_add_value(builder, dictionary->values[index], true);
			}
			jul_add_characters(builder, " }");
			break;
		}
		case JUL_TAG_FUNCTION:
			jul_add_characters(builder, "[Function]");
			break;
		case JUL_TAG_STREAM:
			jul_add_characters(builder, "[Stream]");
			break;
		case JUL_TAG_ERROR:
			jul_add_characters(builder, "[Error: ");
			jul_add_text(builder, value.value.error->message);
			jul_add_characters(builder, "]");
			break;
	}
}

/* Dieselbe Ausgabe wie console.log in JavaScript, Listen und Dictionaries aber immer vollständig in einer Zeile */
static JulEmpty jul_log(int count, const JulValue *values) {
	JulTextBuilder builder = { 0 };
	for (int index = 0; index < count; index++) {
		if (index > 0) {
			jul_add_characters(&builder, " ");
		}
		jul_add_value(&builder, values[index], false);
	}
	jul_add_characters(&builder, "\n");
	fwrite(builder.bytes, 1, (size_t)builder.length, stdout);
	free(builder.bytes);
	return JUL_EMPTY;
}

/* --- Die echte Ausgabe, der Typ Log der core-lib --- */

static JulValue jul_run_system_write(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	jul_log((int)count, arguments);
	return jul_tag_empty(JUL_EMPTY);
}

JUL_TEXT_LITERAL(jul_write_key, 5, "write");
JUL_SHAPE_LITERAL(jul_log_service, 1, JUL_TEXT(jul_write_key));

static JulDictionary *jul_create_system_log(void) {
	return jul_create_dictionary(JUL_SHAPE(jul_log_service), (JulValue[]){
		jul_tag_function(jul_create_function(jul_run_system_write, 0, NULL)),
	});
}

/* --- JSON --- */

static void jul_add_json_text(JulTextBuilder *builder, const JulText *text) {
	jul_add_characters(builder, "\"");
	int64_t chunkStart = 0;
	for (int64_t index = 0; index < text->byteLength; index++) {
		unsigned char byte = (unsigned char)text->bytes[index];
		if (byte >= 0x20 && byte != '"' && byte != '\\') {
			continue;
		}
		jul_add_bytes(builder, &text->bytes[chunkStart], index - chunkStart);
		chunkStart = index + 1;
		switch (byte) {
			case '\b': jul_add_characters(builder, "\\b"); break;
			case '\t': jul_add_characters(builder, "\\t"); break;
			case '\n': jul_add_characters(builder, "\\n"); break;
			case '\f': jul_add_characters(builder, "\\f"); break;
			case '\r': jul_add_characters(builder, "\\r"); break;
			case '"': jul_add_characters(builder, "\\\""); break;
			case '\\': jul_add_characters(builder, "\\\\"); break;
			default: {
				char buffer[8];
				snprintf(buffer, sizeof(buffer), "\\u%04x", byte);
				jul_add_characters(builder, buffer);
			}
		}
	}
	jul_add_bytes(builder, &text->bytes[chunkStart], text->byteLength - chunkStart);
	jul_add_characters(builder, "\"");
}

static void jul_add_json(JulTextBuilder *builder, JulValue value) {
	switch (value.tag) {
		case JUL_TAG_EMPTY:
			jul_add_characters(builder, "null");
			return;
		case JUL_TAG_BOOLEAN:
			jul_add_characters(builder, value.value.boolean ? "true" : "false");
			return;
		case JUL_TAG_INTEGER: {
			char buffer[JUL_NUMBER_TEXT_SIZE];
			int64_t length;
			const char *bytes = jul_get_bytes(value, buffer, &length);
			jul_add_bytes(builder, bytes, length);
			return;
		}
		case JUL_TAG_LARGE_INTEGER:
		case JUL_TAG_FRACTION: {
			JUL_OWNED(text) JulText *text = jul_long_number_to_text(value);
			jul_add_text(builder, text);
			return;
		}
		case JUL_TAG_TEXT:
			jul_add_json_text(builder, value.value.text);
			return;
		case JUL_TAG_LIST:
			for (int64_t index = 0; index < value.value.list->length; index++) {
				jul_add_characters(builder, index ? "," : "[");
				jul_add_json(builder, value.value.list->elements[index]);
			}
			jul_add_characters(builder, "]");
			return;
		case JUL_TAG_DICTIONARY: {
			const JulDictionary *dictionary = value.value.dictionary;
			JulKeyPosition *fields = jul_sort_fields(dictionary);
			for (int64_t index = 0; index < dictionary->shape->length; index++) {
				jul_add_characters(builder, index ? "," : "{");
				jul_add_json_text(builder, fields[index].key);
				jul_add_characters(builder, ":");
				jul_add_json(builder, dictionary->values[fields[index].index]);
			}
			free(fields);
			jul_add_characters(builder, "}");
			return;
		}
		case JUL_TAG_FLOAT:
		case JUL_TAG_FUNCTION:
		case JUL_TAG_STREAM:
		case JUL_TAG_ERROR:
			/* Kein JsonValue */
			break;
	}
	jul_unreachable();
}

static JulText *jul_to_json(JulValue value) {
	JulTextBuilder builder = { 0 };
	jul_add_json(&builder, value);
	return jul_finish_text(&builder);
}

/* Der Text, der gelesen wird, und die Stelle darin */
typedef struct JulJsonReader {
	const JulText *json;
	int64_t position;
} JulJsonReader;

static bool jul_is_json_end(const JulJsonReader *reader) {
	return reader->position >= reader->json->byteLength;
}

/* 0 am Ende. Ein Nullzeichen im Text ist überall ungültig, wer es als Zeichen melden will, prüft vorher das Ende. */
static char jul_peek_json(const JulJsonReader *reader) {
	return jul_is_json_end(reader) ? 0 : reader->json->bytes[reader->position];
}

static void jul_skip_json_space(JulJsonReader *reader) {
	while (!jul_is_json_end(reader) && strchr(" \n\r\t", jul_peek_json(reader)) && jul_peek_json(reader)) {
		reader->position++;
	}
}

static JulValue jul_finish_json_error(JulTextBuilder *builder) {
	return jul_tag_error(jul_create_error(jul_finish_text(builder)));
}

static JulValue jul_json_error(const char *problem) {
	JulTextBuilder builder = { 0 };
	jul_add_characters(&builder, "Invalid JSON. ");
	jul_add_characters(&builder, problem);
	jul_add_characters(&builder, ".");
	return jul_finish_json_error(&builder);
}

/* Hängt die Stelle an. Sie zählt Zeichen, keine Bytes. */
static JulValue jul_locate_json_error(JulTextBuilder *builder, const JulJsonReader *reader, int64_t position, const char *context) {
	int64_t characterCount = 0;
	for (int64_t index = 0; index < position; index++) {
		characterCount += ((unsigned char)reader->json->bytes[index] & 0xC0) != 0x80;
	}
	char buffer[JUL_NUMBER_TEXT_SIZE];
	snprintf(buffer, sizeof(buffer), " at position %" PRId64, characterCount);
	jul_add_characters(builder, buffer);
	jul_add_characters(builder, context);
	jul_add_characters(builder, ".");
	return jul_finish_json_error(builder);
}

static JulValue jul_json_error_at(const JulJsonReader *reader, int64_t position, const char *problem) {
	JulTextBuilder builder = { 0 };
	jul_add_characters(&builder, "Invalid JSON. ");
	jul_add_characters(&builder, problem);
	return jul_locate_json_error(&builder, reader, position, "");
}

/* Nennt nach problem das Zeichen, auf dem reader steht. */
static JulValue jul_json_character_error(const JulJsonReader *reader, const char *problem, int64_t position, const char *context) {
	const JulText *json = reader->json;
	int64_t end = reader->position + 1;
	while (end < json->byteLength && ((unsigned char)json->bytes[end] & 0xC0) == 0x80) {
		end++;
	}
	JulTextBuilder builder = { 0 };
	jul_add_characters(&builder, "Invalid JSON. ");
	jul_add_characters(&builder, problem);
	jul_add_bytes(&builder, &json->bytes[reader->position], end - reader->position);
	return jul_locate_json_error(&builder, reader, position, context);
}

static JulValue jul_unexpected_json(const JulJsonReader *reader, const char *context) {
	return jul_json_character_error(reader, "Unexpected character ", reader->position, context);
}

static JulValue jul_read_json_token(JulJsonReader *reader, const char *token, JulValue value) {
	int64_t length = (int64_t)strlen(token);
	int64_t start = reader->position;
	if (length > reader->json->byteLength - start || memcmp(&reader->json->bytes[start], token, (size_t)length) != 0) {
		char problem[40];
		snprintf(problem, sizeof(problem), "Failed to parse value %s", token);
		return jul_json_error_at(reader, start, problem);
	}
	reader->position += length;
	return value;
}

/* Die Ziffern ab der aktuellen Stelle, geliefert wird ihre Anzahl. */
static int64_t jul_skip_json_digits(JulJsonReader *reader) {
	int64_t start = reader->position;
	while (jul_peek_json(reader) >= '0' && jul_peek_json(reader) <= '9') {
		reader->position++;
	}
	return reader->position - start;
}

/* So weit reicht der Exponent, wie in runtime.ts. */
#define JUL_MAX_DECIMAL_EXPONENT 10000

/* Der Exponent hinter der Zahl, 0 ohne einen. Hinter dem E muss eine Ziffer stehen, sonst gehört es nicht zur Zahl. */
static int64_t jul_read_json_exponent(JulJsonReader *reader) {
	int64_t start = reader->position;
	if (jul_peek_json(reader) != 'e' && jul_peek_json(reader) != 'E') {
		return 0;
	}
	reader->position++;
	bool isNegative = jul_peek_json(reader) == '-';
	if (isNegative || jul_peek_json(reader) == '+') {
		reader->position++;
	}
	int64_t digitStart = reader->position;
	if (jul_skip_json_digits(reader) == 0) {
		reader->position = start;
		return 0;
	}
	int64_t exponent = 0;
	for (int64_t index = digitStart; index < reader->position && exponent <= JUL_MAX_DECIMAL_EXPONENT; index++) {
		exponent = exponent * 10 + (reader->json->bytes[index] - '0');
	}
	return isNegative ? -exponent : exponent;
}

static JulValue jul_read_json_number(JulJsonReader *reader) {
	const char *bytes = reader->json->bytes;
	int64_t start = reader->position;
	bool isNegative = jul_peek_json(reader) == '-';
	reader->position += isNegative;
	int64_t integerStart = reader->position;
	int64_t integerLength = 1;
	if (jul_peek_json(reader) == '0') {
		/* Hinter einer führenden 0 folgt keine weitere Ziffer. */
		reader->position++;
	}
	else {
		integerLength = jul_skip_json_digits(reader);
	}
	if (integerLength == 0) {
		return jul_json_error_at(reader, start, "Failed to parse number");
	}
	int64_t fractionStart = reader->position + 1;
	int64_t fractionLength = 0;
	if (jul_peek_json(reader) == '.') {
		reader->position++;
		fractionLength = jul_skip_json_digits(reader);
		if (fractionLength == 0) {
			/* Der Punkt gehört nicht zur Zahl. */
			reader->position--;
		}
	}
	int64_t exponent = jul_read_json_exponent(reader);
	if (exponent > JUL_MAX_DECIMAL_EXPONENT || exponent < -JUL_MAX_DECIMAL_EXPONENT) {
		return jul_json_error_at(reader, start, "Exponent out of range");
	}
	exponent -= fractionLength;
	int64_t zeroCount = exponent < 0 ? -exponent : exponent;
	/* Zähler und Nenner als Ziffern: Eine Zehnerpotenz ist eine 1 mit Nullen, ein Produkt mit ihr hängt Nullen an. */
	int64_t numeratorLength = integerLength + fractionLength + (exponent > 0 ? zeroCount : 0);
	int64_t capacity = numeratorLength > zeroCount + 1 ? numeratorLength : zeroCount + 1;
	char *digits = jul_allocate_bytes((size_t)capacity);
	memset(digits, '0', (size_t)capacity);
	memcpy(digits, &bytes[integerStart], (size_t)integerLength);
	if (fractionLength) {
		memcpy(&digits[integerLength], &bytes[fractionStart], (size_t)fractionLength);
	}
	JUL_OWNED(tagged) JulValue numerator = jul_read_digits(isNegative, digits, numeratorLength);
	if (exponent >= 0) {
		free(digits);
		return jul_take_tagged(&numerator);
	}
	memset(digits, '0', (size_t)capacity);
	digits[0] = '1';
	JUL_OWNED(tagged) JulValue denominator = jul_read_digits(false, digits, zeroCount + 1);
	free(digits);
	return jul_create_rational(numerator, denominator);
}

/* Vier Hexadezimalziffern ab start. -1: Es sind weniger, count sagt wie viele. */
static int jul_read_hex(const JulText *json, int64_t start, int *count) {
	int unit = 0;
	for (*count = 0; *count < 4; (*count)++) {
		int64_t index = start + *count;
		char byte = index < json->byteLength ? json->bytes[index] : 0;
		int digit = byte >= '0' && byte <= '9' ? byte - '0'
			: byte >= 'a' && byte <= 'f' ? byte - 'a' + 10
			: byte >= 'A' && byte <= 'F' ? byte - 'A' + 10
			: -1;
		if (digit < 0) {
			return -1;
		}
		unit = unit * 16 + digit;
	}
	return unit;
}

static void jul_add_code_point(JulTextBuilder *builder, int codePoint) {
	char bytes[4];
	int length = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
	for (int index = length - 1; index > 0; index--) {
		bytes[index] = (char)(0x80 | (codePoint & 0x3F));
		codePoint >>= 6;
	}
	static const int leads[] = { 0, 0x00, 0xC0, 0xE0, 0xF0 };
	bytes[0] = (char)(leads[length] | codePoint);
	jul_add_bytes(builder, bytes, length);
}

/* Ein Zeichen hinter \u, reader steht auf der ersten Ziffer. Liefert Empty oder den Fehler. */
static JulValue jul_read_json_unicode(JulJsonReader *reader, JulTextBuilder *builder) {
	const JulText *json = reader->json;
	int64_t start = reader->position;
	int count;
	int unit = jul_read_hex(json, start, &count);
	if (unit < 0) {
		return start + count == json->byteLength
			? jul_json_error("String not terminated")
			: jul_json_error_at(reader, start, "Invalid hex code");
	}
	reader->position += 4;
	if (unit >= 0xD800 && unit <= 0xDFFF) {
		/* Ein Zeichen jenseits von U+FFFF steht als Paar da, einzeln ist keine Hälfte ein Zeichen. */
		int64_t next = reader->position;
		bool hasNext = next + 2 <= json->byteLength && json->bytes[next] == '\\' && json->bytes[next + 1] == 'u';
		int lowUnit = hasNext && unit < 0xDC00 ? jul_read_hex(json, next + 2, &count) : -1;
		if (lowUnit < 0xDC00 || lowUnit > 0xDFFF) {
			return jul_json_error_at(reader, start, "Half of a surrogate pair");
		}
		reader->position += 6;
		unit = 0x10000 + ((unit - 0xD800) << 10) + (lowUnit - 0xDC00);
	}
	jul_add_code_point(builder, unit);
	return jul_tag_empty(JUL_EMPTY);
}

/* Ein Escape, reader steht auf dem Zeichen hinter dem Backslash. Liefert Empty oder den Fehler. */
static JulValue jul_read_json_escape(JulJsonReader *reader, JulTextBuilder *builder) {
	if (jul_is_json_end(reader)) {
		return jul_json_error("String not terminated");
	}
	const char *character;
	switch (jul_peek_json(reader)) {
		case '"': character = "\""; break;
		case '\\': character = "\\"; break;
		case '/': character = "/"; break;
		case 'b': character = "\b"; break;
		case 'f': character = "\f"; break;
		case 'n': character = "\n"; break;
		case 'r': character = "\r"; break;
		case 't': character = "\t"; break;
		case 'u':
			reader->position++;
			return jul_read_json_unicode(reader, builder);
		default:
			return jul_json_character_error(reader, "Invalid escape sequence \\", reader->position - 1, "");
	}
	reader->position++;
	jul_add_characters(builder, character);
	return jul_tag_empty(JUL_EMPTY);
}

/* reader steht hinter dem ersten Anführungszeichen. */
static JulValue jul_read_json_text(JulJsonReader *reader) {
	const char *bytes = reader->json->bytes;
	JulTextBuilder builder = { 0 };
	int64_t chunkStart = reader->position;
	while (!jul_is_json_end(reader)) {
		unsigned char byte = (unsigned char)jul_peek_json(reader);
		if (byte >= 0x20 && byte != '"' && byte != '\\') {
			reader->position++;
			continue;
		}
		if (byte < 0x20) {
			free(builder.bytes);
			char problem[48];
			snprintf(problem, sizeof(problem), "Unescaped control character U+%04x", byte);
			return jul_json_error_at(reader, reader->position, problem);
		}
		jul_add_bytes(&builder, &bytes[chunkStart], reader->position - chunkStart);
		reader->position++;
		if (byte == '"') {
			return jul_tag_text(jul_finish_text(&builder));
		}
		JulValue error = jul_read_json_escape(reader, &builder);
		if (error.tag == JUL_TAG_ERROR) {
			free(builder.bytes);
			return error;
		}
		chunkStart = reader->position;
	}
	free(builder.bytes);
	return jul_json_error("String not terminated");
}

static JulValue jul_read_json(JulJsonReader *reader);

/* reader steht hinter der öffnenden Klammer. */
static JulValue jul_read_json_list(JulJsonReader *reader) {
	JUL_OWNED(builder) JulListBuilder builder = { 0 };
	jul_skip_json_space(reader);
	if (jul_peek_json(reader) == ']') {
		reader->position++;
		return jul_tag_empty(JUL_EMPTY);
	}
	while (!jul_is_json_end(reader)) {
		JulValue element = jul_read_json(reader);
		if (element.tag == JUL_TAG_ERROR) {
			return element;
		}
		jul_append(&builder, element);
		jul_skip_json_space(reader);
		if (jul_is_json_end(reader)) {
			break;
		}
		char separator = jul_peek_json(reader);
		if (separator != ',' && separator != ']') {
			return jul_unexpected_json(reader, " while parsing array");
		}
		reader->position++;
		if (separator == ']') {
			return jul_finish_list(&builder);
		}
	}
	return jul_json_error("Array not terminated");
}

/* Hängt Schlüssel und Wert an. Liefert Empty oder den Fehler. */
static JulValue jul_read_json_field(JulJsonReader *reader, JulListBuilder *keysAndValues) {
	if (jul_peek_json(reader) != '"') {
		return jul_unexpected_json(reader, " while parsing object key");
	}
	reader->position++;
	JulValue key = jul_read_json_text(reader);
	if (key.tag == JUL_TAG_ERROR) {
		return key;
	}
	jul_append(keysAndValues, key);
	jul_skip_json_space(reader);
	if (jul_is_json_end(reader)) {
		return jul_json_error("Object not terminated");
	}
	if (jul_peek_json(reader) != ':') {
		return jul_unexpected_json(reader, " while parsing colon");
	}
	reader->position++;
	JulValue value = jul_read_json(reader);
	if (value.tag == JUL_TAG_ERROR) {
		return value;
	}
	jul_append(keysAndValues, value);
	return jul_tag_empty(JUL_EMPTY);
}

/* reader steht hinter der öffnenden Klammer. */
static JulValue jul_read_json_dictionary(JulJsonReader *reader) {
	/* Abwechselnd Schlüssel und Werte, die Anzahl steht erst am Ende fest. */
	JUL_OWNED(builder) JulListBuilder keysAndValues = { 0 };
	jul_skip_json_space(reader);
	if (jul_peek_json(reader) == '}') {
		reader->position++;
		return jul_tag_empty(JUL_EMPTY);
	}
	while (!jul_is_json_end(reader)) {
		JulValue error = jul_read_json_field(reader, &keysAndValues);
		if (error.tag == JUL_TAG_ERROR) {
			return error;
		}
		jul_skip_json_space(reader);
		if (jul_is_json_end(reader)) {
			break;
		}
		char separator = jul_peek_json(reader);
		if (separator != ',' && separator != '}') {
			return jul_unexpected_json(reader, " while parsing object");
		}
		reader->position++;
		if (separator == '}') {
			const JulList *parts = keysAndValues.list;
			JulDictionaryBuilder dictionary = jul_start_dictionary(parts->length / 2);
			for (int64_t index = 0; index < parts->length; index += 2) {
				jul_set_builder_field(&dictionary, parts->elements[index].value.text, jul_retain_tagged(parts->elements[index + 1]));
			}
			return jul_tag_dictionary(jul_finish_dictionary(&dictionary));
		}
		jul_skip_json_space(reader);
	}
	return jul_json_error("Object not terminated");
}

static JulValue jul_read_json(JulJsonReader *reader) {
	jul_skip_json_space(reader);
	if (jul_is_json_end(reader)) {
		return jul_json_error("Unexpected end");
	}
	char character = jul_peek_json(reader);
	switch (character) {
		case 'n':
			return jul_read_json_token(reader, "null", jul_tag_empty(JUL_EMPTY));
		case 't':
			return jul_read_json_token(reader, "true", jul_tag_boolean(true));
		case 'f':
			return jul_read_json_token(reader, "false", jul_tag_boolean(false));
		case '"':
			reader->position++;
			return jul_read_json_text(reader);
		case '[':
			reader->position++;
			return jul_read_json_list(reader);
		case '{':
			reader->position++;
			return jul_read_json_dictionary(reader);
		default:
			return character == '-' || (character >= '0' && character <= '9')
				? jul_read_json_number(reader)
				: jul_unexpected_json(reader, "");
	}
}

/* Liest genau einen Wert, mit denselben Fehlertexten wie in JavaScript. */
static JulValue jul_parse_json(const JulText *json) {
	JulJsonReader reader = { json, 0 };
	JulValue value = jul_read_json(&reader);
	if (value.tag == JUL_TAG_ERROR) {
		return value;
	}
	jul_skip_json_space(&reader);
	if (jul_is_json_end(&reader)) {
		return value;
	}
	jul_release_tagged(value);
	return jul_json_character_error(&reader, "Unexpected extra character ", reader.position, " after parsed value");
}

/* --- Ereignisse --- */

/* Eine Funktion, die erst später läuft */
typedef struct JulTimer {
	struct JulTimer *next;
	int64_t id;
	double dueTime;
	double delay;
	bool isRepeated;
	JulFunction *callback;
} JulTimer;

/* Geordnet nach dueTime, bei gleicher Zeit der ältere zuerst */
static JulTimer *jul_timers = NULL;
static int64_t jul_last_timer_id = 0;

/* Millisekunden seit einem beliebigen festen Zeitpunkt */
static double jul_get_time(void) {
#ifdef _WIN32
	LARGE_INTEGER frequency;
	LARGE_INTEGER counter;
	QueryPerformanceFrequency(&frequency);
	QueryPerformanceCounter(&counter);
	return (double)counter.QuadPart * 1000 / (double)frequency.QuadPart;
#else
	struct timespec now;
	clock_gettime(CLOCK_MONOTONIC, &now);
	return (double)now.tv_sec * 1000 + (double)now.tv_nsec / 1000000;
#endif
}

static void jul_wait(double milliseconds) {
#ifdef _WIN32
	Sleep((DWORD)ceil(milliseconds));
#else
	time_t seconds = (time_t)(milliseconds / 1000);
	struct timespec duration = { seconds, (long)((milliseconds - (double)seconds * 1000) * 1000000) };
	nanosleep(&duration, NULL);
#endif
}

static void jul_insert_timer(JulTimer *timer) {
	timer->dueTime = jul_get_time() + timer->delay;
	JulTimer **place = &jul_timers;
	while (*place && (*place)->dueTime <= timer->dueTime) {
		place = &(*place)->next;
	}
	timer->next = *place;
	*place = timer;
}

/* Übernimmt callback. Die Zeiten zählen wie bei setTimeout in Node: ganze Millisekunden, mindestens eine, was zu groß ist, auch nur eine. */
static int64_t jul_add_timer(double delay, bool isRepeated, JulFunction *callback) {
	JulTimer *timer = jul_allocate_bytes(sizeof(JulTimer));
	*timer = (JulTimer){
		.id = ++jul_last_timer_id,
		.delay = delay >= 1 && delay <= INT32_MAX ? floor(delay) : 1,
		.isRepeated = isRepeated,
		.callback = callback,
	};
	jul_insert_timer(timer);
	return timer->id;
}

/* Nimmt einen Timer aus der Liste, NULL, wenn er nicht mehr darin steht. */
static JulTimer *jul_take_timer(int64_t id) {
	for (JulTimer **place = &jul_timers; *place; place = &(*place)->next) {
		if ((*place)->id == id) {
			JulTimer *timer = *place;
			*place = timer->next;
			return timer;
		}
	}
	return NULL;
}

static void jul_remove_timer(int64_t id) {
	JulTimer *timer = jul_take_timer(id);
	if (timer) {
		jul_release_function(timer->callback);
		free(timer);
	}
}

/*
 * Etwas, das von selbst Ereignisse meldet, etwa ein Fenster. Die Funktion wartet höchstens so viele Millisekunden auf ein Ereignis
 * (INFINITY: bis eines kommt, 0: gar nicht), verarbeitet alle, die da sind, und kehrt zurück. Gewartet wird in ihr, damit ein Ereignis
 * sofort ankommt.
 */
typedef void (*JulEventSource)(double milliseconds);

#define JUL_MAX_EVENT_SOURCES 8
static JulEventSource jul_event_sources[JUL_MAX_EVENT_SOURCES];
static int jul_event_source_count = 0;

/* Das Programm läuft, bis die Quelle wieder abgemeldet ist. */
static void jul_add_event_source(JulEventSource source) {
	if (jul_event_source_count == JUL_MAX_EVENT_SOURCES) {
		jul_abort_with("too many event sources");
	}
	jul_event_sources[jul_event_source_count++] = source;
}

static void jul_remove_event_source(JulEventSource source) {
	for (int index = 0; index < jul_event_source_count; index++) {
		if (jul_event_sources[index] == source) {
			jul_event_sources[index] = jul_event_sources[--jul_event_source_count];
			return;
		}
	}
}

/* Wartet, bis der nächste Timer fällig ist oder ein Ereignis kam. */
static void jul_wait_for_events(double milliseconds) {
	if (milliseconds > 0) {
		/* Was bis hierher ausgegeben wurde, soll zu sehen sein. */
		fflush(stdout);
	}
	if (!jul_event_source_count) {
		if (milliseconds > 0) {
			jul_wait(milliseconds);
		}
		return;
	}
	/* Warten kann nur eine. Bei mehreren kommen alle reihum dran, jede kurz. */
	double share = jul_event_source_count > 1 ? fmin(milliseconds, 5) : milliseconds;
	JulEventSource sources[JUL_MAX_EVENT_SOURCES];
	int count = jul_event_source_count;
	memcpy(sources, jul_event_sources, sizeof(sources));
	for (int index = 0; index < count; index++) {
		sources[index](share);
	}
}

/* Läuft nach dem Programm, bis nichts mehr aussteht. */
static void jul_run_events(void) {
	while (jul_timers || jul_event_source_count) {
		/* Auch vor einem fälligen Timer, sonst käme bei lauter fälligen Timern kein Ereignis an. */
		jul_wait_for_events(jul_timers ? fmax(jul_timers->dueTime - jul_get_time(), 0) : INFINITY);
		if (!jul_timers || jul_timers->dueTime > jul_get_time()) {
			continue;
		}
		int64_t id = jul_timers->id;
		JUL_OWNED(function) JulFunction *callback = jul_retain_function(jul_timers->callback);
		if (!jul_timers->isRepeated) {
			jul_remove_timer(id);
		}
		jul_release_tagged(jul_call(callback, 0, NULL));
		/* Der nächste Lauf zählt ab dem Ende von diesem. Der Aufruf kann den Timer entfernt haben. */
		JulTimer *timer = jul_take_timer(id);
		if (timer) {
			jul_insert_timer(timer);
		}
	}
}

/* --- Stream --- */

/*
 * Dieselben Abläufe wie in runtime.ts. Ein Schreiben von außen bekommt eine neue Nummer (jul_process_id). Ein abgeleiteter Stream rechnet
 * je Nummer höchstens einmal, auch wenn sich mehrere seiner Quellen ändern.
 *
 * Interne Listener sind JulFunction wie die des Programms, was sie brauchen, steht in captures.
 *
 * Speicher: Ein Stream und die von ihm abgeleiteten verweisen aufeinander, und ein Listener kann auf den Stream verweisen, an dem er hängt.
 * Solche Kreise löst complete auf, ein beendeter Stream behält nur seinen letzten Wert. Ohne complete lebt ein Stream bis zum
 * Ende des Programms, wenn etwas an ihm hängt.
 */
static int64_t jul_process_id = 1;

static bool jul_is_current(const JulStream *stream) {
	return stream->lastProcessId == jul_process_id;
}

/* Hat ein Stream noch keinen Wert, ist jeder neu. */
static bool jul_is_last_value(const JulStream *stream, JulValue value) {
	return stream->hasValue && jul_values_equal(value, stream->lastValue);
}

/* compute: rechnet einen abgeleiteten Stream aus und bekommt ihn als Argument. NULL: Der Wert kommt nur über jul_push_value. */
static JulStream *jul_allocate_stream(JulFunction *compute) {
	JulStream *stream = jul_allocate(JUL_KIND_STREAM, sizeof(JulStream));
	JulObject object = stream->object;
	*stream = (JulStream){ .object = object, .compute = compute };
#ifdef JUL_CHECK_LEAKS
	stream->nextLive = jul_live_streams;
	if (jul_live_streams) {
		jul_live_streams->previousLive = stream;
	}
	jul_live_streams = stream;
#endif
	return stream;
}

/* Der aktuelle Wert, mit eigenem Verweis */
static JulValue jul_get_current_value(JulStream *stream) {
	if (!stream->compute || stream->isCompleted || jul_is_current(stream)) {
		return jul_retain_tagged(stream->lastValue);
	}
	/* Der Stream kann dabei enden und compute abgeben. */
	JUL_OWNED(function) JulFunction *compute = jul_retain_function(stream->compute);
	JulValue argument = jul_tag_stream(stream);
	return jul_call(compute, 1, &argument);
}

static void jul_refresh_stream(JulStream *stream) {
	jul_release_tagged(jul_get_current_value(stream));
}

/* value ist geliehen. */
static void jul_push_value(JulStream *stream, JulValue value) {
	if (jul_is_current(stream) || jul_is_last_value(stream, value)) {
		return;
	}
	if (stream->isCompleted) {
		jul_abort_with("Can not push to completed stream.");
	}
	/* Ein Listener kann den Stream beenden, abmelden oder schon den nächsten Wert schreiben. */
	JUL_OWNED(stream) JulStream *current = jul_retain_stream(stream);
	JUL_OWNED(tagged) JulValue pushed = jul_retain_tagged(value);
	jul_assign_tagged(&stream->lastValue, jul_retain_tagged(value));
	stream->hasValue = true;
	stream->lastProcessId = jul_process_id;
	JUL_OWNED(builder) JulListBuilder listeners = { 0 };
	for (int64_t index = 0; stream->listeners.list && index < stream->listeners.list->length; index++) {
		jul_append(&listeners, jul_retain_tagged(stream->listeners.list->elements[index]));
	}
	for (int64_t index = 0; listeners.list && index < listeners.list->length; index++) {
		jul_release_tagged(jul_call(listeners.list->elements[index].value.function, 1, &pushed));
	}
}

/*
 * Der neue Wert eines abgeleiteten Streams. Anders als bei jul_push_value ist ein beendeter Stream kein Fehler: Ein anderer Listener der
 * Quelle kann ihn bei demselben Wert beendet haben, oder die Berechnung selbst.
 */
static void jul_forward_value(JulStream *stream, JulValue value) {
	if (!stream->isCompleted) {
		jul_push_value(stream, value);
	}
}

/* Ohne den Aufruf mit dem aktuellen Wert */
static void jul_add_listener(JulStream *stream, JulFunction *listener) {
	if (!stream->isCompleted) {
		jul_append(&stream->listeners, jul_tag_function(jul_retain_function(listener)));
	}
}

static JulEmpty jul_subscribe(JulStream *stream, JulFunction *listener) {
	JUL_OWNED(tagged) JulValue value = jul_get_current_value(stream);
	jul_release_tagged(jul_call(listener, 1, &value));
	jul_add_listener(stream, listener);
	return JUL_EMPTY;
}

/* Entfernt value aus einer Liste im Aufbau, die Reihenfolge der anderen bleibt. count: so viele Elemente gehören zusammen. */
static void jul_remove_part(JulListBuilder *builder, const JulObject *object, int64_t count) {
	JulList *list = builder->list;
	int64_t length = list ? list->length : 0;
	for (int64_t index = 0; index < length; index += count) {
		if (list->elements[index].value.object != object) {
			continue;
		}
		JulValue removed[2];
		memcpy(removed, &list->elements[index], (size_t)count * sizeof(JulValue));
		memmove(&list->elements[index], &list->elements[index + count], (size_t)(length - index - count) * sizeof(JulValue));
		list->length -= count;
		for (int64_t part = 0; part < count; part++) {
			jul_release_tagged(removed[part]);
		}
		return;
	}
}

/* Danach verweist er nur noch auf seinen letzten Wert. */
static void jul_clear_stream(JulStream *stream) {
	JulFunction *compute = jul_take_function(&stream->compute);
	JulValue lists[] = {
		jul_finish_list(&stream->listeners),
		jul_finish_list(&stream->completionListeners),
		jul_finish_list(&stream->adopters),
		jul_finish_list(&stream->inners),
	};
	jul_release_function(compute);
	for (int64_t index = 0; index < 4; index++) {
		jul_release_tagged(lists[index]);
	}
}

static JulEmpty jul_complete(JulStream *stream) {
	if (stream->isCompleted) {
		return JUL_EMPTY;
	}
	JUL_OWNED(stream) JulStream *current = jul_retain_stream(stream);
	stream->isCompleted = true;
	JUL_OWNED(tagged) JulValue completionListeners = jul_finish_list(&stream->completionListeners);
	JulValue argument = jul_tag_stream(stream);
	for (int64_t index = 0; index < jul_length(completionListeners); index++) {
		jul_release_tagged(jul_call(completionListeners.value.list->elements[index].value.function, 1, &argument));
	}
	jul_clear_stream(stream);
	return JUL_EMPTY;
}

static bool jul_has_listeners(const JulStream *stream) {
	return stream->listeners.list && stream->listeners.list->length;
}

static void jul_complete_if_abandoned(JulStream *stream) {
	if (stream->stopsWithoutListeners && stream->lostLastListener && !jul_has_listeners(stream)) {
		jul_complete(stream);
	}
}

static void jul_unsubscribe(JulStream *stream, const JulFunction *listener) {
	jul_remove_part(&stream->adopters, &listener->object, 2);
	jul_remove_part(&stream->listeners, &listener->object, 1);
	if (!jul_has_listeners(stream)) {
		stream->lostLastListener = true;
		jul_complete_if_abandoned(stream);
	}
}

static void jul_stop_without_listeners(JulStream *stream) {
	if (stream->stopsWithoutListeners) {
		return;
	}
	JUL_OWNED(stream) JulStream *current = jul_retain_stream(stream);
	stream->stopsWithoutListeners = true;
	JUL_OWNED(tagged) JulValue adopters = jul_finish_list(&stream->adopters);
	for (int64_t index = 1; index < jul_length(adopters); index += 2) {
		jul_stop_without_listeners(adopters.value.list->elements[index].value.stream);
	}
	jul_complete_if_abandoned(stream);
}

/*
 * target ist von source abgeleitet und hängt dort mit listener. Übernimmt stopsWithoutListeners, auch nachträglich: Hinter einem flatSwitchMap$
 * über einem Zustand steckt erst Arbeit, wenn ein innerer Stream sie mitbringt. jul_unsubscribe hebt es wieder auf.
 */
static void jul_adopt_from(JulStream *target, JulStream *source, JulFunction *listener) {
	if (source->stopsWithoutListeners) {
		jul_stop_without_listeners(target);
	}
	else if (!source->isCompleted && !target->stopsWithoutListeners) {
		jul_append(&source->adopters, jul_tag_function(jul_retain_function(listener)));
		jul_append(&source->adopters, jul_tag_stream(jul_retain_stream(target)));
	}
}

/* listener läuft am Ende des Streams, bei einem beendeten sofort, und bekommt ihn als Argument. Übernimmt listener. */
static void jul_on_completed(JulStream *stream, JulFunction *listener) {
	if (!stream->isCompleted) {
		jul_append(&stream->completionListeners, jul_tag_function(listener));
		return;
	}
	JulValue argument = jul_tag_stream(stream);
	jul_release_tagged(jul_call(listener, 1, &argument));
	jul_release_function(listener);
}

static JulValue jul_share_stream(JulStream *stream) {
	return jul_tag_stream(jul_retain_stream(stream));
}

static JulValue jul_share_function(JulFunction *function) {
	return jul_tag_function(jul_retain_function(function));
}

/* Interne Listener. Dahinter steht, was in captures liegt. */

/* target */
static JulValue jul_run_refresh(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	jul_refresh_stream(self->captures[0].value.stream);
	return jul_tag_empty(JUL_EMPTY);
}

/* target */
static JulValue jul_run_complete(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	return jul_tag_empty(jul_complete(self->captures[0].value.stream));
}

/* Abwechselnd eine Quelle und der Listener, der dort hängt */
static JulValue jul_run_unsubscribe(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	for (int64_t index = 0; index < self->captureCount; index += 2) {
		jul_unsubscribe(self->captures[index].value.stream, self->captures[index + 1].value.function);
	}
	return jul_tag_empty(JUL_EMPTY);
}

static JulFunction *jul_create_stream_listener(JulCode code, JulStream *target) {
	return jul_create_function(code, 1, (JulValue[]){ jul_share_stream(target) });
}

static void jul_unsubscribe_on_completed(JulStream *target, JulStream *source, JulFunction *listener) {
	jul_on_completed(target, jul_create_function(jul_run_unsubscribe, 2, (JulValue[]){ jul_share_stream(source), jul_share_function(listener) }));
}

/* --- Streams erzeugen --- */

/* Übernimmt initialValue. */
static JulStream *jul_create_source(JulValue initialValue) {
	JulStream *stream = jul_allocate_stream(NULL);
	stream->lastValue = initialValue;
	stream->hasValue = true;
	stream->lastProcessId = jul_process_id;
	return stream;
}

/* Ein Schreiben von außen: target */
static JulValue jul_run_push(JulFunction *self, int64_t count, const JulValue *arguments) {
	jul_process_id++;
	jul_push_value(self->captures[0].value.stream, jul_get_argument(count, arguments, 0));
	return jul_tag_empty(JUL_EMPTY);
}

JUL_TEXT_LITERAL(jul_value_stream, 6, "value$");
JUL_TEXT_LITERAL(jul_push, 4, "push");
JUL_SHAPE_LITERAL(jul_stream_source, 2, JUL_TEXT(jul_value_stream), JUL_TEXT(jul_push));

/* Übernimmt initialValue. */
static JulDictionary *jul_create_stream(JulValue initialValue) {
	JulStream *stream = jul_create_source(initialValue);
	JulValue push = jul_tag_function(jul_create_stream_listener(jul_run_push, stream));
	return jul_create_dictionary(JUL_SHAPE(jul_stream_source), (JulValue[]){ jul_tag_stream(stream), push });
}

/* Übernimmt value. */
static JulStream *jul_create_completed_stream(JulValue value) {
	JulStream *stream = jul_create_source(value);
	jul_complete(stream);
	return stream;
}

/* Die Nummer eines Timers */
static JulValue jul_run_remove_timer(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	jul_remove_timer(self->captures[0].value.integer);
	return jul_tag_empty(JUL_EMPTY);
}

/* --- Zufall, der Typ Random der core-lib --- */

/* Die unteren 32 Bit eines Zufallszustands */
static uint32_t jul_to_random_state(JulValue value) {
	if (value.tag == JUL_TAG_LARGE_INTEGER) {
		uint32_t digit = value.value.largeInteger->digits[0];
		return value.value.largeInteger->isNegative ? 0 - digit : digit;
	}
	return (uint32_t)jul_untag_integer(value);
}

/* Setzt state auf den nächsten Zustand (mulberry32) und liefert dessen Zufallszahl mit 32 Bit. */
static uint32_t jul_next_random(uint32_t *state) {
	*state += 0x6D2B79F5u;
	uint32_t bits = *state;
	bits = (bits ^ (bits >> 15)) * (bits | 1);
	bits ^= bits + (bits ^ (bits >> 7)) * (bits | 61);
	return bits ^ (bits >> 14);
}

JUL_TEXT_LITERAL(jul_value_key, 5, "value");
JUL_TEXT_LITERAL(jul_shuffled_key, 8, "shuffled");
JUL_TEXT_LITERAL(jul_next_random_state_key, 15, "nextRandomState");
JUL_SHAPE_LITERAL(jul_draw_result, 2, JUL_TEXT(jul_value_key), JUL_TEXT(jul_next_random_state_key));
JUL_SHAPE_LITERAL(jul_shuffle_result, 2, JUL_TEXT(jul_shuffled_key), JUL_TEXT(jul_next_random_state_key));

/* floor(bits / 2^32 * bound) + 1, für jede Größe von bound exakt */
static JulValue jul_scale_random(uint32_t bits, JulValue bound) {
	if (bound.tag == JUL_TAG_INTEGER) {
		return jul_tag_integer((int64_t)(((__int128)bits * bound.value.integer) >> 32) + 1);
	}
	JulValue range = jul_tag_integer(INT64_C(4294967296));
	JUL_OWNED(tagged) JulValue product = jul_multiply(jul_tag_integer(bits), bound);
	JUL_OWNED(tagged) JulValue rest = jul_modulo(product, range);
	JUL_OWNED(tagged) JulValue difference = jul_subtract(product, rest);
	JUL_OWNED(tagged) JulValue quotient = jul_divide(difference, range);
	return jul_add(quotient, jul_tag_integer(1));
}

static JulDictionary *jul_draw_random_integer(JulValue randomState, JulValue bound) {
	uint32_t state = jul_to_random_state(randomState);
	uint32_t bits = jul_next_random(&state);
	return jul_create_dictionary(JUL_SHAPE(jul_draw_result), (JulValue[]){ jul_scale_random(bits, bound), jul_tag_integer(state) });
}

/* Fisher-Yates */
static JulDictionary *jul_shuffle(JulValue values, JulValue randomState) {
	if (values.tag == JUL_TAG_EMPTY) {
		return jul_create_dictionary(JUL_SHAPE(jul_shuffle_result), (JulValue[]){ values, jul_retain_tagged(randomState) });
	}
	int64_t length = jul_length(values);
	JulList *shuffled = jul_allocate_list(length);
	for (int64_t index = 0; index < length; index++) {
		shuffled->elements[index] = jul_retain_tagged(jul_get_element(values, index + 1));
	}
	uint32_t state = jul_to_random_state(randomState);
	for (int64_t index = length - 1; index > 0; index--) {
		int64_t other = (int64_t)(((uint64_t)jul_next_random(&state) * (uint64_t)(index + 1)) >> 32);
		JulValue element = shuffled->elements[index];
		shuffled->elements[index] = shuffled->elements[other];
		shuffled->elements[other] = element;
	}
	return jul_create_dictionary(JUL_SHAPE(jul_shuffle_result), (JulValue[]){ jul_tag_list(shuffled), jul_tag_integer(state) });
}

static JulValue jul_run_system_create_seed(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	(void)count;
	(void)arguments;
	uint64_t mixed = (uint64_t)time(NULL) ^ (uint64_t)(jul_get_time() * 1000.0);
	uint32_t state = (uint32_t)mixed;
	return jul_tag_integer(jul_next_random(&state));
}

JUL_TEXT_LITERAL(jul_create_seed_key, 10, "createSeed");
JUL_SHAPE_LITERAL(jul_random_service, 1, JUL_TEXT(jul_create_seed_key));

static JulDictionary *jul_create_system_random(void) {
	return jul_create_dictionary(JUL_SHAPE(jul_random_service), (JulValue[]){
		jul_tag_function(jul_create_function(jul_run_system_create_seed, 0, NULL)),
	});
}

/* --- Die echte Uhr, der Typ Clock der core-lib --- */

/* delayMilliseconds, repeats, callback. Liefert die Funktion, die den Timer löscht. */
static JulValue jul_run_system_start_timer(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	(void)count;
	int64_t id = jul_add_timer(jul_untag_float(arguments[0]), arguments[1].value.boolean, jul_retain_function(arguments[2].value.function));
	return jul_tag_function(jul_create_function(jul_run_remove_timer, 1, (JulValue[]){ jul_tag_integer(id) }));
}

JUL_TEXT_LITERAL(jul_no_date, 37, "Dates are not supported natively yet.");

/* getCurrentDate und getCurrentTimeZone, weil es nativ noch kein Date gibt */
static JulValue jul_run_system_date(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	(void)count;
	(void)arguments;
	jul_crash(JUL_TEXT(jul_no_date));
}

JUL_TEXT_LITERAL(jul_current_date, 11, "getCurrentDate");
JUL_TEXT_LITERAL(jul_current_time_zone, 15, "getCurrentTimeZone");
JUL_TEXT_LITERAL(jul_start_timer_key, 10, "startTimer");
JUL_SHAPE_LITERAL(jul_clock, 3, JUL_TEXT(jul_current_date), JUL_TEXT(jul_current_time_zone), JUL_TEXT(jul_start_timer_key));

static JulDictionary *jul_create_system_clock(void) {
	return jul_create_dictionary(JUL_SHAPE(jul_clock), (JulValue[]){
		jul_tag_function(jul_create_function(jul_run_system_date, 0, NULL)),
		jul_tag_function(jul_create_function(jul_run_system_date, 0, NULL)),
		jul_tag_function(jul_create_function(jul_run_system_start_timer, 0, NULL)),
	});
}

/* Startet den Timer über die Uhr und löscht ihn am Ende des Streams. Übernimmt callback. */
static void jul_start_timer(JulStream *stream, JulValue clock, double delay, bool isRepeated, JulFunction *callback) {
	stream->stopsWithoutListeners = true;
	JulValue startTimer = jul_get_field(clock, JUL_TEXT(jul_start_timer_key));
	JulValue arguments[] = { jul_tag_float(delay), jul_tag_boolean(isRepeated), jul_tag_function(callback) };
	JulValue stopTimer = jul_call(startTimer.value.function, 3, arguments);
	jul_release_function(callback);
	jul_on_completed(stream, stopTimer.value.function);
}

/* target, value */
static JulValue jul_run_delay(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	jul_process_id++;
	jul_push_value(self->captures[0].value.stream, self->captures[1]);
	return jul_tag_empty(jul_complete(self->captures[0].value.stream));
}

/* Übernimmt value. */
static JulStream *jul_delay(double delay, JulValue value, JulValue clock) {
	JulStream *stream = jul_create_source(jul_tag_empty(JUL_EMPTY));
	jul_start_timer(stream, clock, delay, false, jul_create_function(jul_run_delay, 2, (JulValue[]){ jul_share_stream(stream), value }));
	return stream;
}

/* target, Anzahl oder Empty */
static JulValue jul_run_interval(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	JulStream *stream = self->captures[0].value.stream;
	jul_process_id++;
	JulValue elapsed = jul_tag_integer(stream->lastValue.value.integer + 1);
	jul_push_value(stream, elapsed);
	if (jul_values_equal(elapsed, self->captures[1])) {
		jul_complete(stream);
	}
	return jul_tag_empty(JUL_EMPTY);
}

static JulStream *jul_interval(double delay, JulValue count, JulValue clock) {
	JulStream *stream = jul_create_source(jul_tag_integer(0));
	if (count.tag == JUL_TAG_INTEGER && count.value.integer == 0) {
		jul_complete(stream);
		return stream;
	}
	jul_start_timer(stream, clock, delay, true, jul_create_function(jul_run_interval, 2, (JulValue[]){ jul_share_stream(stream), jul_retain_tagged(count) }));
	return stream;
}

/* --- Streams ableiten --- */

/* Eine Berechnung ist fertig. Liefert den Wert, den der Stream jetzt hat. Übernimmt value. */
static JulValue jul_update_stream(JulStream *stream, JulValue value) {
	if (jul_is_last_value(stream, value)) {
		stream->lastProcessId = jul_process_id;
	}
	else {
		jul_forward_value(stream, value);
	}
	jul_release_tagged(value);
	return jul_retain_tagged(stream->lastValue);
}

/* source, transform, der zuletzt umgerechnete Wert, ob es ihn schon gibt */
static JulValue jul_compute_map(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	JulStream *mapped = arguments[0].value.stream;
	JUL_OWNED(tagged) JulValue value = jul_get_current_value(self->captures[0].value.stream);
	if (self->captures[3].value.boolean && jul_values_equal(value, self->captures[2])) {
		mapped->lastProcessId = jul_process_id;
		return jul_retain_tagged(mapped->lastValue);
	}
	JulValue result = jul_call(self->captures[1].value.function, 1, &value);
	jul_assign_tagged(&self->captures[2], jul_take_tagged(&value));
	self->captures[3].value.boolean = true;
	jul_forward_value(mapped, result);
	jul_release_tagged(result);
	return jul_retain_tagged(mapped->lastValue);
}

static JulStream *jul_map_stream(JulStream *source, JulFunction *transform) {
	JulStream *mapped = jul_allocate_stream(jul_create_function(jul_compute_map, 4, (JulValue[]){
		jul_share_stream(source), jul_share_function(transform), jul_tag_empty(JUL_EMPTY), jul_tag_boolean(false),
	}));
	JUL_OWNED(function) JulFunction *refresh = jul_create_stream_listener(jul_run_refresh, mapped);
	jul_subscribe(source, refresh);
	jul_adopt_from(mapped, source, refresh);
	jul_unsubscribe_on_completed(mapped, source, refresh);
	jul_on_completed(source, jul_create_stream_listener(jul_run_complete, mapped));
	return mapped;
}

/* callback, der bisherige Stand */
static JulValue jul_run_aggregate(JulFunction *self, int64_t count, const JulValue *arguments) {
	JulValue next = jul_call(self->captures[0].value.function, 2, (JulValue[]){ self->captures[1], jul_get_argument(count, arguments, 0) });
	jul_assign_tagged(&self->captures[1], next);
	return jul_retain_tagged(self->captures[1]);
}

/* map$, das sich den letzten Stand merkt. Übernimmt den Startwert. */
static JulStream *jul_aggregate_stream(JulStream *source, JulValue initialValue, JulFunction *callback) {
	JUL_OWNED(function) JulFunction *step = jul_create_function(jul_run_aggregate, 2, (JulValue[]){ jul_share_function(callback), initialValue });
	return jul_map_stream(source, step);
}

/* Die Quellen */
static JulValue jul_compute_combine(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	JUL_OWNED(builder) JulListBuilder values = { 0 };
	for (int64_t index = 0; index < self->captureCount; index++) {
		jul_append(&values, jul_get_current_value(self->captures[index].value.stream));
	}
	return jul_update_stream(arguments[0].value.stream, jul_finish_list(&values));
}

/* Endet mit der letzten Quelle: target, die Quellen */
static JulValue jul_run_complete_combine(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	for (int64_t index = 1; index < self->captureCount; index++) {
		if (!self->captures[index].value.stream->isCompleted) {
			return jul_tag_empty(JUL_EMPTY);
		}
	}
	return jul_tag_empty(jul_complete(self->captures[0].value.stream));
}

/* sources: Streams */
static JulStream *jul_combine_streams(int64_t count, const JulValue *sources) {
	JulValue *captures = jul_allocate_bytes((size_t)(count + 1) * 2 * sizeof(JulValue));
	for (int64_t index = 0; index < count; index++) {
		captures[index] = jul_retain_tagged(sources[index]);
	}
	JulStream *combined = jul_allocate_stream(jul_create_function(jul_compute_combine, count, captures));
	JUL_OWNED(function) JulFunction *refresh = jul_create_stream_listener(jul_run_refresh, combined);
	for (int64_t index = 0; index < count; index++) {
		jul_subscribe(sources[index].value.stream, refresh);
		jul_adopt_from(combined, sources[index].value.stream, refresh);
		captures[index * 2] = jul_retain_tagged(sources[index]);
		captures[index * 2 + 1] = jul_share_function(refresh);
	}
	jul_on_completed(combined, jul_create_function(jul_run_unsubscribe, count * 2, captures));
	/* Vor dem Beenden den Wert berechnen, ein beendeter Stream liefert nur noch seinen letzten Wert. */
	jul_refresh_stream(combined);
	captures[0] = jul_share_stream(combined);
	for (int64_t index = 0; index < count; index++) {
		captures[index + 1] = jul_retain_tagged(sources[index]);
	}
	JUL_OWNED(function) JulFunction *completeIfDone = jul_create_function(jul_run_complete_combine, count + 1, captures);
	free(captures);
	for (int64_t index = 0; index < count; index++) {
		jul_on_completed(sources[index].value.stream, jul_retain_function(completeIfDone));
	}
	jul_release_tagged(jul_call(completeIfDone, 0, NULL));
	return combined;
}

/* target, so viele Werte fehlen noch */
static JulValue jul_run_take(JulFunction *self, int64_t count, const JulValue *arguments) {
	JulStream *taken = self->captures[0].value.stream;
	jul_forward_value(taken, jul_get_argument(count, arguments, 0));
	self->captures[1].value.integer--;
	if (self->captures[1].value.integer == 0) {
		jul_complete(taken);
	}
	return jul_tag_empty(JUL_EMPTY);
}

static JulStream *jul_take_values(JulStream *source, int64_t count) {
	JulStream *taken = jul_create_source(jul_retain_tagged(source->lastValue));
	JUL_OWNED(function) JulFunction *listener = jul_create_function(jul_run_take, 2, (JulValue[]){ jul_share_stream(taken), jul_tag_integer(count) });
	jul_add_listener(source, listener);
	jul_adopt_from(taken, source, listener);
	jul_unsubscribe_on_completed(taken, source, listener);
	jul_on_completed(source, jul_create_stream_listener(jul_run_complete, taken));
	return taken;
}

static JulValue jul_run_identity(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	return jul_retain_tagged(jul_get_argument(count, arguments, 0));
}

JUL_FUNCTION_LITERAL(jul_identity, jul_run_identity);

static JulStream *jul_take_until(JulStream *source, JulStream *notifier) {
	JulStream *taken = jul_map_stream(source, &jul_identity);
	JUL_OWNED(function) JulFunction *complete = jul_create_stream_listener(jul_run_complete, taken);
	jul_add_listener(notifier, complete);
	jul_on_completed(notifier, jul_retain_function(complete));
	jul_unsubscribe_on_completed(taken, notifier, complete);
	return taken;
}

/*
 * flatMergeMap$: Der Stream liefert die Werte aller inneren Streams. In inners stehen die laufenden, abwechselnd der Stream und der Listener,
 * der dort hängt.
 */

/* source: der Stream der inneren Streams */
static JulValue jul_compute_merge(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	JulStream *merged = arguments[0].value.stream;
	/* Die Quellen aktualisieren sich beim Abfragen und melden Neues über ihre Listener. */
	jul_refresh_stream(self->captures[0].value.stream);
	JUL_OWNED(builder) JulListBuilder inners = { 0 };
	for (int64_t index = 0; merged->inners.list && index < merged->inners.list->length; index += 2) {
		jul_append(&inners, jul_retain_tagged(merged->inners.list->elements[index]));
	}
	for (int64_t index = 0; inners.list && index < inners.list->length; index++) {
		jul_refresh_stream(inners.list->elements[index].value.stream);
	}
	return jul_retain_tagged(merged->lastValue);
}

/* target */
static JulValue jul_run_forward(JulFunction *self, int64_t count, const JulValue *arguments) {
	jul_forward_value(self->captures[0].value.stream, jul_get_argument(count, arguments, 0));
	return jul_tag_empty(JUL_EMPTY);
}

static void jul_complete_merge_if_done(JulStream *merged, const JulStream *source) {
	if (source->isCompleted && !(merged->inners.list && merged->inners.list->length)) {
		jul_complete(merged);
	}
}

/* target, source */
static JulValue jul_run_complete_merge(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	jul_complete_merge_if_done(self->captures[0].value.stream, self->captures[1].value.stream);
	return jul_tag_empty(JUL_EMPTY);
}

/* Ein innerer Stream endet: target, source. Er selbst ist das Argument. */
static JulValue jul_run_complete_inner(JulFunction *self, int64_t count, const JulValue *arguments) {
	JulStream *merged = self->captures[0].value.stream;
	jul_remove_part(&merged->inners, jul_get_argument(count, arguments, 0).value.object, 2);
	jul_complete_merge_if_done(merged, self->captures[1].value.stream);
	return jul_tag_empty(JUL_EMPTY);
}

/* Ein neuer innerer Stream: target, source */
static JulValue jul_run_merge_inner(JulFunction *self, int64_t count, const JulValue *arguments) {
	JulStream *merged = self->captures[0].value.stream;
	JulStream *inner = jul_get_argument(count, arguments, 0).value.stream;
	JUL_OWNED(function) JulFunction *forward = jul_create_stream_listener(jul_run_forward, merged);
	jul_subscribe(inner, forward);
	jul_adopt_from(merged, inner, forward);
	if (merged->isCompleted) {
		/* Der erste Wert von inner hat ihn beendet. */
		jul_unsubscribe(inner, forward);
	}
	else if (!inner->isCompleted) {
		jul_append(&merged->inners, jul_share_stream(inner));
		jul_append(&merged->inners, jul_share_function(forward));
		jul_on_completed(inner, jul_create_function(jul_run_complete_inner, 2, (JulValue[]){ jul_share_stream(merged), jul_retain_tagged(self->captures[1]) }));
	}
	return jul_tag_empty(JUL_EMPTY);
}

/* Das Ende von flatMergeMap$: Es ist das Argument. */
static JulValue jul_run_unsubscribe_inners(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)self;
	JUL_OWNED(tagged) JulValue inners = jul_finish_list(&jul_get_argument(count, arguments, 0).value.stream->inners);
	for (int64_t index = 0; index < jul_length(inners); index += 2) {
		jul_unsubscribe(inners.value.list->elements[index].value.stream, inners.value.list->elements[index + 1].value.function);
	}
	return jul_tag_empty(JUL_EMPTY);
}

JUL_FUNCTION_LITERAL(jul_unsubscribe_inners, jul_run_unsubscribe_inners);

static JulStream *jul_flat_merge(JulStream *source, JulFunction *transform) {
	JUL_OWNED(stream) JulStream *streams = jul_map_stream(source, transform);
	JulStream *merged = jul_allocate_stream(jul_create_function(jul_compute_merge, 1, (JulValue[]){ jul_share_stream(streams) }));
	JUL_OWNED(function) JulFunction *listener = jul_create_function(jul_run_merge_inner, 2, (JulValue[]){ jul_share_stream(merged), jul_share_stream(streams) });
	jul_subscribe(streams, listener);
	jul_adopt_from(merged, streams, listener);
	/* streams hat sonst niemand. */
	jul_on_completed(merged, jul_create_stream_listener(jul_run_complete, streams));
	jul_on_completed(merged, &jul_unsubscribe_inners);
	jul_on_completed(streams, jul_create_function(jul_run_complete_merge, 2, (JulValue[]){ jul_share_stream(merged), jul_share_stream(streams) }));
	return merged;
}

/* flatSwitchMap$: source, der Stream der inneren Streams */
static JulValue jul_compute_switch(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	JUL_OWNED(tagged) JulValue inner = jul_get_current_value(self->captures[0].value.stream);
	return jul_update_stream(arguments[0].value.stream, jul_get_current_value(inner.value.stream));
}

/* Meldet sich vom laufenden inneren Stream ab: target, der innere Stream oder Empty, der Listener dort */
static void jul_leave_inner(JulFunction *switchInner) {
	if (switchInner->captures[1].tag == JUL_TAG_STREAM) {
		jul_unsubscribe(switchInner->captures[1].value.stream, switchInner->captures[2].value.function);
	}
}

/* Ein neuer innerer Stream, captures wie bei jul_leave_inner */
static JulValue jul_run_switch_inner(JulFunction *self, int64_t count, const JulValue *arguments) {
	JulStream *inner = jul_get_argument(count, arguments, 0).value.stream;
	JUL_OWNED(tagged) JulValue previous = jul_take_tagged(&self->captures[1]);
	JUL_OWNED(tagged) JulValue previousListener = jul_take_tagged(&self->captures[2]);
	JulFunction *refresh = jul_create_stream_listener(jul_run_refresh, self->captures[0].value.stream);
	jul_assign_tagged(&self->captures[1], jul_share_stream(inner));
	jul_assign_tagged(&self->captures[2], jul_tag_function(refresh));
	jul_subscribe(inner, refresh);
	/* Erst nach dem Abonnieren: Liefert transform$ denselben Stream erneut, verlöre er sonst kurz den letzten Abonnenten. */
	if (previous.tag == JUL_TAG_STREAM) {
		jul_unsubscribe(previous.value.stream, previousListener.value.function);
	}
	jul_adopt_from(self->captures[0].value.stream, inner, refresh);
	if (self->captures[0].value.stream->isCompleted) {
		/* Der erste Wert von inner hat ihn beendet. */
		jul_leave_inner(self);
	}
	return jul_tag_empty(JUL_EMPTY);
}

/* Das Ende von flatSwitchMap$: die Funktion mit jul_run_switch_inner */
static JulValue jul_run_leave_inner(JulFunction *self, int64_t count, const JulValue *arguments) {
	(void)count;
	(void)arguments;
	jul_leave_inner(self->captures[0].value.function);
	return jul_tag_empty(JUL_EMPTY);
}

/* Der äußere Stream endet und ist das Argument. Der letzte innere entscheidet, wann es ganz vorbei ist: target */
static JulValue jul_run_complete_with_inner(JulFunction *self, int64_t count, const JulValue *arguments) {
	JUL_OWNED(tagged) JulValue inner = jul_get_current_value(jul_get_argument(count, arguments, 0).value.stream);
	jul_on_completed(inner.value.stream, jul_create_stream_listener(jul_run_complete, self->captures[0].value.stream));
	return jul_tag_empty(JUL_EMPTY);
}

static JulStream *jul_flat_switch(JulStream *source, JulFunction *transform) {
	JUL_OWNED(stream) JulStream *streams = jul_map_stream(source, transform);
	JulStream *switched = jul_allocate_stream(jul_create_function(jul_compute_switch, 1, (JulValue[]){ jul_share_stream(streams) }));
	JUL_OWNED(function) JulFunction *listener = jul_create_function(jul_run_switch_inner, 3, (JulValue[]){
		jul_share_stream(switched), jul_tag_empty(JUL_EMPTY), jul_tag_empty(JUL_EMPTY),
	});
	jul_subscribe(streams, listener);
	jul_adopt_from(switched, streams, listener);
	/* streams hat sonst niemand. */
	jul_on_completed(switched, jul_create_stream_listener(jul_run_complete, streams));
	jul_on_completed(switched, jul_create_function(jul_run_leave_inner, 1, (JulValue[]){ jul_share_function(listener) }));
	jul_on_completed(streams, jul_create_stream_listener(jul_run_complete_with_inner, switched));
	return switched;
}

#ifdef JUL_CHECK_LEAKS
/*
 * Nach dem Ende läuft kein Listener mehr. Was dann noch lebt, hält sich gegenseitig (siehe oben) und gehört niemandem. Ein Stream, dem danach noch
 * ein Verweis fehlt, fällt in jul_check_leaks auf.
 */
static void jul_clear_streams(void) {
	for (JulStream *stream = jul_live_streams; stream; stream = stream->nextLive) {
		jul_retain_stream(stream);
	}
	for (JulStream *stream = jul_live_streams; stream; stream = stream->nextLive) {
		stream->isCompleted = true;
		jul_clear_stream(stream);
		jul_assign_tagged(&stream->lastValue, jul_tag_empty(JUL_EMPTY));
	}
	for (JulStream *stream = jul_live_streams; stream;) {
		JulStream *next = stream->nextLive;
		jul_release_stream(stream);
		stream = next;
	}
}
#endif

/* --- Programm --- */

static int jul_argument_count;
static char **jul_arguments;

/* Für .c-Dateien: ein Argument der Kommandozeile, 1 ist das erste hinter dem Programm. Ohne ein solches ist das Ergebnis Empty. */
static JulValue jul_get_program_argument(int64_t index) {
	if (index < 1 || index >= jul_argument_count) {
		return jul_tag_empty(JUL_EMPTY);
	}
	const char *argument = jul_arguments[index];
#ifdef _WIN32
	/* Windows liefert sie in der Codepage des Systems. */
	int wideLength = MultiByteToWideChar(CP_ACP, 0, argument, -1, NULL, 0);
	wchar_t *wide = jul_allocate_bytes((size_t)wideLength * sizeof(wchar_t));
	MultiByteToWideChar(CP_ACP, 0, argument, -1, wide, wideLength);
	/* Die Länge zählt das Nullzeichen am Ende mit. */
	int byteLength = WideCharToMultiByte(CP_UTF8, 0, wide, wideLength, NULL, 0, NULL, NULL) - 1;
	JulText *text = jul_allocate_text(byteLength);
	WideCharToMultiByte(CP_UTF8, 0, wide, wideLength - 1, text->bytes, byteLength, NULL, NULL);
	free(wide);
#else
	int64_t byteLength = (int64_t)strlen(argument);
	JulText *text = jul_allocate_text(byteLength);
	memcpy(text->bytes, argument, (size_t)byteLength);
#endif
	return jul_tag_text(text);
}

static void jul_start(int argumentCount, char **arguments) {
	jul_argument_count = argumentCount;
	jul_arguments = arguments;
#ifdef _WIN32
	/* Sonst schreibt Windows \r\n und zeigt UTF-8 falsch an. */
	_setmode(_fileno(stdout), _O_BINARY);
	_setmode(_fileno(stderr), _O_BINARY);
	SetConsoleOutputCP(CP_UTF8);
#endif
}

#ifdef JUL_CHECK_LEAKS
/* Nach dem Freigeben der globalen Variablen */
static void jul_check_leaks(void) {
	jul_clear_streams();
	if (jul_live_objects != 0) {
		fflush(stdout);
		fprintf(stderr, "internal error: %" PRId64 " values are not freed\n", jul_live_objects);
		exit(1);
	}
}
#endif

static int jul_end(void) {
	return fflush(stdout) == 0 ? 0 : 1;
}
