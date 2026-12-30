static JulValue nextState(JulValue state) {
	return jul_tag_integer((int64_t)((uint32_t)jul_clamp_integer(state) * 1664525u + 1013904223u));
}

static double half(double value) {
	return value / 2;
}

static bool startsWith(JulText *text, JulText *prefix) {
	return text->byteLength >= prefix->byteLength
		&& memcmp(text->bytes, prefix->bytes, (size_t)prefix->byteLength) == 0;
}

static JulValue reverse(JulValue values) {
	JUL_OWNED(builder) JulListBuilder builder = { 0 };
	for (int64_t index = jul_length(values); index > 0; index--) {
		jul_append(&builder, jul_retain_tagged(jul_get_element(values, index)));
	}
	return jul_finish_list(&builder);
}

JUL_TEXT_LITERAL(firstKey, 5, "first");
JUL_TEXT_LITERAL(restKey, 4, "rest");
JUL_SHAPE_LITERAL(splitShape, 2, JUL_TEXT(firstKey), JUL_TEXT(restKey));

static JulText *copyBytes(const char *bytes, int64_t length) {
	JulText *copy = jul_allocate_text(length);
	memcpy(copy->bytes, bytes, (size_t)length);
	return copy;
}

static JulDictionary *split(JulText *text) {
	JulValue rest = text->byteLength > 1
		? jul_tag_text(copyBytes(text->bytes + 1, text->byteLength - 1))
		: jul_tag_empty(JUL_EMPTY);
	return jul_create_dictionary(JUL_SHAPE(splitShape), (JulValue[]){ jul_tag_text(copyBytes(text->bytes, 1)), rest });
}

static JulValue applyTwice(JulValue start, JulFunction *change) {
	JUL_OWNED(tagged) JulValue once = jul_call(change, 1, &start);
	return jul_call(change, 1, &once);
}

static JulValue square(JulValue value) {
	return jul_multiply(value, value);
}

static JulEmpty printTwice(JulText *text) {
	JulValue value = jul_tag_text(text);
	jul_log(1, &value);
	return jul_log(1, &value);
}
