/*
 * Die Schleife von bench-native-runtime.ts, wie measure in bench-runtime.ts: je Fall eine Zeile JSON.
 * Mit JUL_CHECK_LEAKS zählt sie statt der Zeit, was ein Aufruf an Speicher anlegt.
 */

/* Ein Lauf mehr wärmt auf und zählt nicht. */
#define MEASURED_RUN_COUNT 15
/* Länger als etwa so muss ein Lauf nicht dauern, wie maxRunMs in bench-native-runtime.ts. */
#define MAX_RUN_MS 30

static void callFunction(JulText *label, JulFunction *function, JulValue input, JulValue expected, JulValue resultField) {
	JUL_OWNED(tagged) JulValue result = jul_call(function, 1, &input);
	JulValue compared = resultField.tag == JUL_TAG_TEXT
		? jul_get_field(result, resultField.value.text)
		: result;
	if (!jul_values_equal(compared, expected)) {
		fprintf(stderr, "%.*s: wrong result\n", (int)label->byteLength, label->bytes);
		exit(1);
	}
}

static JulEmpty measure(JulText *label, JulValue function, JulList *inputs, JulList *expected, JulValue callCount, JulValue resultField) {
	JulFunction *called = jul_untag_function(function);
	printf("{\"label\":\"%.*s\",", (int)label->byteLength, label->bytes);
#ifdef JUL_CHECK_LEAKS
	(void)callCount;
	/* Im Mittel über die Eingaben. Was nur der erste Aufruf anlegt, zählt nicht. */
	int64_t allocationCount = 0;
	int64_t allocatedBytes = 0;
	for (int run = 0; run < 2; run++) {
		allocationCount = jul_allocation_count;
		allocatedBytes = jul_allocated_bytes;
		for (int64_t index = 0; index < inputs->length; index++) {
			callFunction(label, called, inputs->elements[index], expected->elements[index], resultField);
		}
	}
	printf("\"allocations\":%.17g,\"bytes\":%.17g}\n",
		(double)(jul_allocation_count - allocationCount) / (double)inputs->length,
		(double)(jul_allocated_bytes - allocatedBytes) / (double)inputs->length);
#else
	int64_t count = jul_clamp_integer(callCount);
	/* Millisekunden je Aufruf */
	printf("\"durations\":[");
	for (int run = 0; run <= MEASURED_RUN_COUNT; run++) {
		double start = jul_get_time();
		for (int64_t call = 0; call < count; call++) {
			int64_t index = call % inputs->length;
			callFunction(label, called, inputs->elements[index], expected->elements[index], resultField);
		}
		double duration = jul_get_time() - start;
		if (run > 0) {
			printf("%s%.17g", run > 1 ? "," : "", duration / (double)count);
		}
		else if (duration > MAX_RUN_MS) {
			/* Jede Eingabe kommt gleich oft dran. */
			int64_t rounds = (int64_t)((double)count * MAX_RUN_MS / duration) / inputs->length;
			count = (rounds > 0 ? rounds : 1) * inputs->length;
		}
	}
	printf("]}\n");
#endif
	return JUL_EMPTY;
}
