/* main gehört dem erzeugten Programm, SDL soll es nicht ersetzen. */
#define SDL_MAIN_HANDLED
#include <SDL2/SDL.h>

JUL_TEXT_LITERAL(window_key_x, 1, "x");
JUL_TEXT_LITERAL(window_key_y, 1, "y");
JUL_TEXT_LITERAL(window_key_width, 5, "width");
JUL_TEXT_LITERAL(window_key_height, 6, "height");
JUL_TEXT_LITERAL(window_key_color, 5, "color");
JUL_TEXT_LITERAL(window_key_red, 3, "red");
JUL_TEXT_LITERAL(window_key_green, 5, "green");
JUL_TEXT_LITERAL(window_key_blue, 4, "blue");

JUL_TEXT_LITERAL(window_button_up, 2, "up");
JUL_TEXT_LITERAL(window_button_down, 4, "down");
JUL_TEXT_LITERAL(window_button_left, 4, "left");
JUL_TEXT_LITERAL(window_button_right, 5, "right");
JUL_TEXT_LITERAL(window_button_a, 1, "a");
JUL_TEXT_LITERAL(window_button_b, 1, "b");
JUL_TEXT_LITERAL(window_button_x, 1, "x");
JUL_TEXT_LITERAL(window_button_y, 1, "y");
JUL_TEXT_LITERAL(window_button_l, 1, "l");
JUL_TEXT_LITERAL(window_button_r, 1, "r");
JUL_TEXT_LITERAL(window_button_start, 5, "start");
JUL_TEXT_LITERAL(window_button_select, 6, "select");

typedef struct WindowButton {
	SDL_Keycode key;
	SDL_GameControllerButton controllerButton;
	JulText *name;
} WindowButton;

static const WindowButton window_buttons[] = {
	{ SDLK_UP, SDL_CONTROLLER_BUTTON_DPAD_UP, JUL_TEXT(window_button_up) },
	{ SDLK_DOWN, SDL_CONTROLLER_BUTTON_DPAD_DOWN, JUL_TEXT(window_button_down) },
	{ SDLK_LEFT, SDL_CONTROLLER_BUTTON_DPAD_LEFT, JUL_TEXT(window_button_left) },
	{ SDLK_RIGHT, SDL_CONTROLLER_BUTTON_DPAD_RIGHT, JUL_TEXT(window_button_right) },
	{ SDLK_RETURN, SDL_CONTROLLER_BUTTON_A, JUL_TEXT(window_button_a) },
	{ SDLK_ESCAPE, SDL_CONTROLLER_BUTTON_B, JUL_TEXT(window_button_b) },
	{ SDLK_x, SDL_CONTROLLER_BUTTON_X, JUL_TEXT(window_button_x) },
	{ SDLK_y, SDL_CONTROLLER_BUTTON_Y, JUL_TEXT(window_button_y) },
	{ SDLK_l, SDL_CONTROLLER_BUTTON_LEFTSHOULDER, JUL_TEXT(window_button_l) },
	{ SDLK_r, SDL_CONTROLLER_BUTTON_RIGHTSHOULDER, JUL_TEXT(window_button_r) },
	{ SDLK_F1, SDL_CONTROLLER_BUTTON_START, JUL_TEXT(window_button_start) },
	{ SDLK_F2, SDL_CONTROLLER_BUTTON_BACK, JUL_TEXT(window_button_select) },
};

static struct {
	/* NULL: kein Fenster offen */
	SDL_Window *window;
	SDL_Renderer *renderer;
	JulFunction *onButtonPress;
	JulValue frame;
	/* Das Fenster zeigt frame noch nicht. */
	bool isOutdated;
} window_state;

static _Noreturn void window_fail(const char *action) {
	fprintf(stderr, "%s: %s\n", action, SDL_GetError());
	exit(1);
}

static int window_get_integer(JulValue record, const JulText *key) {
	int64_t value = jul_clamp_integer(jul_get_field(record, key));
	/* Weiter draußen ist nichts mehr zu sehen, und SDL rechnet noch damit. */
	const int64_t limit = 1 << 24;
	return (int)(value < -limit ? -limit : value > limit ? limit : value);
}

static void window_draw(void) {
	window_state.isOutdated = false;
	SDL_Renderer *renderer = window_state.renderer;
	SDL_SetRenderDrawColor(renderer, 0, 0, 0, SDL_ALPHA_OPAQUE);
	SDL_RenderClear(renderer);
	for (int64_t index = 1; index <= jul_length(window_state.frame); index++) {
		JulValue shape = jul_get_element(window_state.frame, index);
		JulValue color = jul_get_field(shape, JUL_TEXT(window_key_color));
		SDL_SetRenderDrawColor(
			renderer,
			(Uint8)window_get_integer(color, JUL_TEXT(window_key_red)),
			(Uint8)window_get_integer(color, JUL_TEXT(window_key_green)),
			(Uint8)window_get_integer(color, JUL_TEXT(window_key_blue)),
			SDL_ALPHA_OPAQUE);
		SDL_RenderFillRect(renderer, &(SDL_Rect){
			.x = window_get_integer(shape, JUL_TEXT(window_key_x)),
			.y = window_get_integer(shape, JUL_TEXT(window_key_y)),
			.w = window_get_integer(shape, JUL_TEXT(window_key_width)),
			.h = window_get_integer(shape, JUL_TEXT(window_key_height)),
		});
	}
	SDL_RenderPresent(renderer);
}

static void window_press(const WindowButton *button) {
	/* Der Aufruf kann das Fenster schließen. */
	JUL_OWNED(function) JulFunction *onButtonPress = jul_retain_function(window_state.onButtonPress);
	JulValue name = jul_tag_text(button->name);
	jul_release_tagged(jul_call(onButtonPress, 1, &name));
}

static JulEmpty closeWindow(void);

static void window_handle(const SDL_Event *event) {
	const int buttonCount = sizeof(window_buttons) / sizeof(window_buttons[0]);
	switch (event->type) {
		case SDL_QUIT:
			closeWindow();
			return;
		case SDL_WINDOWEVENT:
			/* Größe geändert oder wieder sichtbar */
			window_state.isOutdated = true;
			return;
		case SDL_KEYDOWN:
			for (int index = 0; index < buttonCount && !event->key.repeat; index++) {
				if (window_buttons[index].key == event->key.keysym.sym) {
					window_press(&window_buttons[index]);
					return;
				}
			}
			return;
		case SDL_CONTROLLERDEVICEADDED:
			/* Bis zum Ende offen, SDL_Quit schließt ihn. */
			SDL_GameControllerOpen(event->cdevice.which);
			return;
		case SDL_CONTROLLERBUTTONDOWN:
			for (int index = 0; index < buttonCount; index++) {
				if (window_buttons[index].controllerButton == event->cbutton.button) {
					window_press(&window_buttons[index]);
					return;
				}
			}
			return;
		default:
			return;
	}
}

static void window_wait(double milliseconds) {
	/* Erst hier und nicht in drawFrame: Von mehreren Bildern zu einem Ereignis ist nur das letzte zu sehen. */
	if (window_state.isOutdated) {
		window_draw();
	}
	SDL_Event event;
	bool hasEvent = milliseconds > INT32_MAX
		? SDL_WaitEvent(&event)
		: SDL_WaitEventTimeout(&event, (int)ceil(milliseconds));
	while (hasEvent) {
		window_handle(&event);
		hasEvent = window_state.window && SDL_PollEvent(&event);
	}
}

static JulEmpty openWindow(JulText *title, JulValue width, JulValue height, JulFunction *onButtonPress) {
	if (window_state.window) {
		jul_abort_with("There is already an open window.");
	}
	SDL_SetMainReady();
	if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_GAMECONTROLLER)) {
		window_fail("SDL_Init");
	}
	int logicalWidth = (int)jul_clamp_integer(width);
	int logicalHeight = (int)jul_clamp_integer(height);
	SDL_Window *window = SDL_CreateWindow(title->bytes, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, logicalWidth, logicalHeight, SDL_WINDOW_RESIZABLE);
	if (!window) {
		window_fail("SDL_CreateWindow");
	}
	SDL_Renderer *renderer = SDL_CreateRenderer(window, -1, SDL_RENDERER_PRESENTVSYNC);
	if (!renderer) {
		window_fail("SDL_CreateRenderer");
	}
	SDL_RenderSetLogicalSize(renderer, logicalWidth, logicalHeight);
	window_state.window = window;
	window_state.renderer = renderer;
	window_state.onButtonPress = jul_retain_function(onButtonPress);
	window_state.frame = jul_tag_empty(JUL_EMPTY);
	window_state.isOutdated = true;
	jul_add_event_source(window_wait);
	return JUL_EMPTY;
}

static JulEmpty drawFrame(JulValue frame) {
	if (window_state.window) {
		jul_assign_tagged(&window_state.frame, jul_retain_tagged(frame));
		window_state.isOutdated = true;
	}
	return JUL_EMPTY;
}

static JulEmpty closeWindow(void) {
	if (!window_state.window) {
		return JUL_EMPTY;
	}
	jul_remove_event_source(window_wait);
	SDL_DestroyRenderer(window_state.renderer);
	SDL_DestroyWindow(window_state.window);
	window_state.window = NULL;
	window_state.renderer = NULL;
	SDL_Quit();
	jul_release_function(jul_take_function(&window_state.onButtonPress));
	jul_release_tagged(jul_take_tagged(&window_state.frame));
	return JUL_EMPTY;
}
