/*
 * Die Laufzeit nativer Programme. Der Compiler bindet sie am Anfang des erzeugten C ein (emitter/c/native-program.ts), es gibt
 * deshalb keine Header-Datei.
 *
 * Speicher: Texte, Listen, Dictionaries und Funktionen zählen, wie viele Stellen auf sie verweisen, und verschwinden mit der letzten.
 * Sie sind unveränderlich und enthalten nur, was es vor ihnen gab, Zyklen entstehen also nicht. Eine Funktion, die sich selbst
 * aufruft, verwendet dafür self und keine Kopie ihres eigenen Werts.
 * - Argumente sind geliehen: Der Aufrufer behält seinen Verweis, bis der Aufruf fertig ist.
 * - Ein Ergebnis gehört dem Aufrufer. Ausnahme sind die Zugriffe auf Teile (jul_get_element, jul_get_field, jul_destructure),
 *   ihr Ergebnis ist geliehen und gilt, solange es das Ganze gibt.
 * - Was in einen neuen Wert kommt (jul_create_list, jul_append …), geht in dessen Besitz über.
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

typedef enum JulKind { JUL_KIND_TEXT, JUL_KIND_LIST, JUL_KIND_SHAPE, JUL_KIND_DICTIONARY, JUL_KIND_FUNCTION } JulKind;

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

struct JulList;
struct JulDictionary;
struct JulFunction;

/* Ab JUL_TAG_TEXT hat der Wert eigenen Speicher. */
typedef enum JulTag {
	JUL_TAG_EMPTY,
	JUL_TAG_BOOLEAN,
	JUL_TAG_INTEGER,
	JUL_TAG_TEXT,
	JUL_TAG_LIST,
	JUL_TAG_DICTIONARY,
	JUL_TAG_FUNCTION
} JulTag;

/* Ein Wert, der seine Art selbst nennt, für Typen wie Or(Integer Text) und Any und für alles, was in einem anderen Wert liegt */
typedef struct JulValue {
	JulTag tag;
	union {
		bool boolean;
		int64_t integer;
		JulObject *object;
		JulText *text;
		struct JulList *list;
		struct JulDictionary *dictionary;
		struct JulFunction *function;
	} value;
} JulValue;

/* Nie leer, das ist Empty. */
typedef struct JulList {
	JulObject object;
	int64_t length;
	JulValue elements[];
} JulList;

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

static _Noreturn void jul_no_branch_matched(void) {
	jul_abort_with("no branch matched");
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
#endif

static void *jul_allocate_bytes(size_t size) {
	void *memory = malloc(size);
	if (!memory) {
		jul_abort_with("out of memory");
	}
	return memory;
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
		object = jul_allocate_bytes(size);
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
		jul_chunk_position = jul_allocate_bytes(JUL_CHUNK_SIZE);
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
	JulObject *object = jul_allocate_memory(size);
	object->referenceCount = 1;
	object->kind = kind;
#ifdef JUL_CHECK_LEAKS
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
		if (values[index].tag >= JUL_TAG_TEXT) {
			jul_release_part(values[index].value.object, toFree);
		}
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
			case JUL_KIND_TEXT:
				break;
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

JUL_DEFINE_OBJECT_REFERENCE(text, JulText)
JUL_DEFINE_OBJECT_REFERENCE(list, JulList)
JUL_DEFINE_OBJECT_REFERENCE(shape, JulShape)
JUL_DEFINE_OBJECT_REFERENCE(dictionary, JulDictionary)
JUL_DEFINE_OBJECT_REFERENCE(function, JulFunction)

static JulValue jul_retain_tagged(JulValue value) {
	if (value.tag >= JUL_TAG_TEXT) {
		jul_retain_object(value.value.object);
	}
	return value;
}

static void jul_release_tagged(JulValue value) {
	if (value.tag >= JUL_TAG_TEXT) {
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

static JulText *jul_allocate_text(int64_t byteLength) {
	JulText *text = jul_allocate(JUL_KIND_TEXT, sizeof(JulText) + (size_t)byteLength);
	text->byteLength = byteLength;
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

#define JUL_INTEGER_TEXT_SIZE 24

/* Die Bytes eines Texts oder Integers. buffer hat JUL_INTEGER_TEXT_SIZE Bytes. */
static const char *jul_get_bytes(JulValue part, char *buffer, int64_t *byteLength) {
	if (part.tag == JUL_TAG_INTEGER) {
		*byteLength = snprintf(buffer, JUL_INTEGER_TEXT_SIZE, "%" PRId64, part.value.integer);
		return buffer;
	}
	JulText *text = jul_untag_text(part);
	*byteLength = text->byteLength;
	return text->bytes;
}

static JulText *jul_join_texts(const JulValue *parts, int64_t count, const JulText *separator) {
	char buffer[JUL_INTEGER_TEXT_SIZE];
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

/* Eine Liste im Aufbau. Ohne Elemente hat sie noch keinen Speicher. */
typedef struct JulListBuilder {
	JulList *list;
	int64_t capacity;
} JulListBuilder;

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
	return jul_get_range(values, start, end.tag == JUL_TAG_EMPTY ? INT64_MAX : jul_untag_integer(end));
}

static JulValue jul_flatten(JulValue values) {
	JulListBuilder builder = { 0 };
	int64_t length = jul_length(values);
	for (int64_t index = 0; index < length; index++) {
		jul_append_all(&builder, values.value.list->elements[index]);
	}
	return jul_finish_list(&builder);
}

static JulValue jul_range(int64_t start, int64_t end) {
	if (start > end) {
		return jul_tag_empty(JUL_EMPTY);
	}
	int64_t length;
	if (__builtin_sub_overflow(end, start, &length)
		|| length >= INT64_MAX / (int64_t)sizeof(JulValue) - (int64_t)sizeof(JulList)) {
		jul_abort_with("out of memory");
	}
	JulList *list = jul_allocate_list(length + 1);
	for (int64_t index = 0; index <= length; index++) {
		list->elements[index] = jul_tag_integer(start + index);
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

/* Ein fehlendes Feld ist Empty. */
static JulValue jul_get_field(JulValue dictionary, const JulText *key) {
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

static JulDictionary *jul_combine_fields(int64_t count, const JulField *fields) {
	int64_t capacity = 0;
	for (int64_t index = 0; index < count; index++) {
		capacity += fields[index].key ? 1 : jul_count_fields(fields[index].value);
	}
	JulDictionaryBuilder builder = jul_start_dictionary(capacity);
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

static JulEmpty jul_repeat(int64_t count, JulFunction *iteratee) {
	for (int64_t index = 0; index < count; index++) {
		jul_release_tagged(jul_call(iteratee, 1, (JulValue[]){ jul_tag_integer(index + 1) }));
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
		case JUL_TAG_TEXT:
			return jul_texts_equal(first.value.text, second.value.text);
		case JUL_TAG_LIST:
			return jul_lists_equal(first.value.list, second.value.list);
		case JUL_TAG_DICTIONARY:
			return jul_dictionaries_equal(first.value.dictionary, second.value.dictionary);
		case JUL_TAG_FUNCTION:
			/* Ob zwei Funktionen dasselbe tun, lässt sich nicht feststellen. */
			return first.value.function == second.value.function;
	}
	jul_unreachable();
}

/* --- Ausgabe --- */

static bool jul_contains(const JulText *text, char character) {
	return memchr(text->bytes, character, (size_t)text->byteLength) != NULL;
}

/* Ein Text innerhalb eines anderen Werts, in dem Anführungszeichen, das er nicht enthält */
static void jul_print_quoted(const JulText *text) {
	char quote = !jul_contains(text, '\'') ? '\''
		: !jul_contains(text, '"') ? '"'
		: !jul_contains(text, '`') ? '`'
		: '\'';
	fputc(quote, stdout);
	for (int64_t index = 0; index < text->byteLength; index++) {
		unsigned char byte = (unsigned char)text->bytes[index];
		switch (byte) {
			case '\b': fputs("\\b", stdout); break;
			case '\t': fputs("\\t", stdout); break;
			case '\n': fputs("\\n", stdout); break;
			case '\f': fputs("\\f", stdout); break;
			case '\r': fputs("\\r", stdout); break;
			case '\\': fputs("\\\\", stdout); break;
			default:
				if (byte == (unsigned char)quote) {
					fputc('\\', stdout);
					fputc(byte, stdout);
				}
				else if (byte < 0x20 || byte == 0x7F) {
					printf("\\x%02X", byte);
				}
				else {
					fputc(byte, stdout);
				}
		}
	}
	fputc(quote, stdout);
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

static void jul_print(JulValue value, bool isNested) {
	const int64_t maxSafeInteger = INT64_C(9007199254740991);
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
			if (isNested) {
				jul_print_quoted(value.value.text);
			}
			else {
				fwrite(value.value.text->bytes, 1, (size_t)value.value.text->byteLength, stdout);
			}
			break;
		case JUL_TAG_LIST:
			for (int64_t index = 0; index < value.value.list->length; index++) {
				fputs(index ? ", " : "[ ", stdout);
				jul_print(value.value.list->elements[index], true);
			}
			fputs(" ]", stdout);
			break;
		case JUL_TAG_DICTIONARY: {
			const JulDictionary *dictionary = value.value.dictionary;
			for (int64_t index = 0; index < dictionary->shape->length; index++) {
				const JulText *key = dictionary->shape->keys[index];
				fputs(index ? ", " : "{ ", stdout);
				if (jul_is_name(key)) {
					fwrite(key->bytes, 1, (size_t)key->byteLength, stdout);
				}
				else {
					jul_print_quoted(key);
				}
				fputs(": ", stdout);
				jul_print(dictionary->values[index], true);
			}
			fputs(" }", stdout);
			break;
		}
		case JUL_TAG_FUNCTION:
			fputs("[Function]", stdout);
			break;
	}
}

/* Dieselbe Ausgabe wie console.log in JavaScript, Listen und Dictionaries aber immer vollständig in einer Zeile */
static JulEmpty jul_log(int count, const JulValue *values) {
	for (int index = 0; index < count; index++) {
		if (index > 0) {
			fputc(' ', stdout);
		}
		jul_print(values[index], false);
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

#ifdef JUL_CHECK_LEAKS
/* Nach dem Freigeben der globalen Variablen */
static void jul_check_leaks(void) {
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
