typedef struct Device {
	JulFunction *onEvent;
	int64_t event;
	int64_t eventCount;
	double nextTime;
} Device;

static Device device;

static void waitForDevice(double milliseconds) {
	double rest = device.nextTime - jul_get_time();
	if (rest > milliseconds) {
		jul_wait(milliseconds);
		return;
	}
	if (rest > 0) {
		jul_wait(rest);
	}
	device.nextTime = jul_get_time() + 50;
	device.event++;
	JUL_OWNED(function) JulFunction *onEvent = jul_retain_function(device.onEvent);
	if (device.event == device.eventCount) {
		jul_remove_event_source(waitForDevice);
		jul_release_function(jul_take_function(&device.onEvent));
	}
	JulValue event = jul_tag_integer(device.event);
	jul_release_tagged(jul_call(onEvent, 1, &event));
}

static JulEmpty startDevice(JulValue eventCount, JulFunction *onEvent) {
	device = (Device){
		.onEvent = jul_retain_function(onEvent),
		.eventCount = jul_clamp_integer(eventCount),
		.nextTime = jul_get_time() + 50,
	};
	jul_add_event_source(waitForDevice);
	return JUL_EMPTY;
}
