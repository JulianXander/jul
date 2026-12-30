/* main gehört dem erzeugten Programm, SDL soll es nicht ersetzen. */
#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <SDL_image.h>
#include <SDL_ttf.h>

/* Im Programm selbst, damit auf dem Gerät keine Datei fehlen kann. */
static const unsigned char window_font_file[] = {
#embed "font/DejaVuSans.ttf"
};

JUL_TEXT_LITERAL(window_key_type, 4, "type");
JUL_TEXT_LITERAL(window_key_path, 4, "path");
JUL_TEXT_LITERAL(window_key_text, 4, "text");
JUL_TEXT_LITERAL(window_key_align, 5, "align");
JUL_TEXT_LITERAL(window_key_size, 4, "size");
JUL_TEXT_LITERAL(window_key_x, 1, "x");
JUL_TEXT_LITERAL(window_key_y, 1, "y");
JUL_TEXT_LITERAL(window_key_width, 5, "width");
JUL_TEXT_LITERAL(window_key_height, 6, "height");
JUL_TEXT_LITERAL(window_key_color, 5, "color");
JUL_TEXT_LITERAL(window_key_red, 3, "red");
JUL_TEXT_LITERAL(window_key_green, 5, "green");
JUL_TEXT_LITERAL(window_key_blue, 4, "blue");

JUL_TEXT_LITERAL(window_text, 4, "text");
JUL_TEXT_LITERAL(window_image, 5, "image");
JUL_TEXT_LITERAL(window_center, 6, "center");
JUL_TEXT_LITERAL(window_right, 5, "right");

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

/* Eine geöffnete Schriftgröße */
typedef struct WindowFont {
	struct WindowFont *next;
	int size;
	TTF_Font *font;
} WindowFont;

/* Eine geladene Bilddatei */
typedef struct WindowImage {
	struct WindowImage *next;
	JulText *path;
	/* NULL: ließ sich nicht laden */
	SDL_Texture *texture;
	/* Wann zuletzt gezeichnet, siehe drawCount */
	int64_t lastUse;
} WindowImage;

/* Darüber fällt das am längsten nicht gezeichnete Bild weg, ein Handheld hat wenig Speicher. */
#define WINDOW_MAX_IMAGES 128

static struct {
	/* NULL: kein Fenster offen */
	SDL_Window *window;
	SDL_Renderer *renderer;
	JulFunction *onButtonPress;
	/* Funktion oder Empty */
	JulValue onClick;
	/* Die Einheiten, in denen gezeichnet wird */
	int width;
	int height;
	JulValue frame;
	/* Das Fenster zeigt frame noch nicht. */
	bool isOutdated;
	WindowFont *fonts;
	WindowImage *images;
	int imageCount;
	int64_t drawCount;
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

static SDL_Color window_get_color(JulValue shape) {
	JulValue color = jul_get_field(shape, JUL_TEXT(window_key_color));
	return (SDL_Color){
		.r = (Uint8)window_get_integer(color, JUL_TEXT(window_key_red)),
		.g = (Uint8)window_get_integer(color, JUL_TEXT(window_key_green)),
		.b = (Uint8)window_get_integer(color, JUL_TEXT(window_key_blue)),
		.a = SDL_ALPHA_OPAQUE,
	};
}

static SDL_Rect window_get_area(JulValue shape) {
	return (SDL_Rect){
		.x = window_get_integer(shape, JUL_TEXT(window_key_x)),
		.y = window_get_integer(shape, JUL_TEXT(window_key_y)),
		.w = window_get_integer(shape, JUL_TEXT(window_key_width)),
		.h = window_get_integer(shape, JUL_TEXT(window_key_height)),
	};
}

static void window_draw_rectangle(JulValue shape) {
	SDL_Color color = window_get_color(shape);
	SDL_Rect area = window_get_area(shape);
	SDL_SetRenderDrawColor(window_state.renderer, color.r, color.g, color.b, color.a);
	SDL_RenderFillRect(window_state.renderer, &area);
}

static TTF_Font *window_get_font(int size) {
	for (WindowFont *entry = window_state.fonts; entry; entry = entry->next) {
		if (entry->size == size) {
			return entry->font;
		}
	}
	TTF_Font *font = TTF_OpenFontRW(SDL_RWFromConstMem(window_font_file, sizeof(window_font_file)), 1, size);
	if (!font) {
		window_fail("TTF_OpenFontRW");
	}
	WindowFont *entry = jul_allocate_bytes(sizeof(WindowFont));
	*entry = (WindowFont){ .next = window_state.fonts, .size = size, .font = font };
	window_state.fonts = entry;
	return font;
}

static void window_draw_text(JulValue shape) {
	const JulText *text = jul_untag_text(jul_get_field(shape, JUL_TEXT(window_key_text)));
	int size = window_get_integer(shape, JUL_TEXT(window_key_size));
	SDL_Surface *surface = TTF_RenderUTF8_Blended(window_get_font(size > 1000 ? 1000 : size), text->bytes, window_get_color(shape));
	if (!surface) {
		/* Text ohne Breite */
		return;
	}
	const JulText *align = jul_untag_text(jul_get_field(shape, JUL_TEXT(window_key_align)));
	int width = surface->w;
	SDL_Rect area = {
		.x = window_get_integer(shape, JUL_TEXT(window_key_x))
			- (jul_texts_equal(align, JUL_TEXT(window_center)) ? width / 2
				: jul_texts_equal(align, JUL_TEXT(window_right)) ? width
				: 0),
		.y = window_get_integer(shape, JUL_TEXT(window_key_y)),
		.w = width,
		.h = surface->h,
	};
	SDL_Texture *texture = SDL_CreateTextureFromSurface(window_state.renderer, surface);
	SDL_FreeSurface(surface);
	SDL_RenderCopy(window_state.renderer, texture, NULL, &area);
	SDL_DestroyTexture(texture);
}

/* Nimmt ein Bild aus der Liste und gibt es frei. */
static void window_remove_image(WindowImage **place) {
	WindowImage *image = *place;
	*place = image->next;
	window_state.imageCount--;
	SDL_DestroyTexture(image->texture);
	jul_release_text(image->path);
	free(image);
}

static SDL_Texture *window_get_image(JulText *path) {
	WindowImage **oldest = NULL;
	for (WindowImage **place = &window_state.images; *place; place = &(*place)->next) {
		if (jul_texts_equal((*place)->path, path)) {
			(*place)->lastUse = window_state.drawCount;
			return (*place)->texture;
		}
		if (!oldest || (*place)->lastUse < (*oldest)->lastUse) {
			oldest = place;
		}
	}
	if (window_state.imageCount >= WINDOW_MAX_IMAGES) {
		window_remove_image(oldest);
	}
	SDL_Texture *texture = IMG_LoadTexture(window_state.renderer, path->bytes);
	if (!texture) {
		fprintf(stderr, "window: %s\n", IMG_GetError());
	}
	WindowImage *image = jul_allocate_bytes(sizeof(WindowImage));
	*image = (WindowImage){
		.next = window_state.images,
		.path = jul_retain_text(path),
		.texture = texture,
		.lastUse = window_state.drawCount,
	};
	window_state.images = image;
	window_state.imageCount++;
	return texture;
}

static void window_draw_image(JulValue shape) {
	SDL_Texture *texture = window_get_image(jul_untag_text(jul_get_field(shape, JUL_TEXT(window_key_path))));
	if (texture) {
		SDL_Rect area = window_get_area(shape);
		SDL_RenderCopy(window_state.renderer, texture, NULL, &area);
	}
}

static void window_draw(void) {
	window_state.isOutdated = false;
	window_state.drawCount++;
	SDL_Renderer *renderer = window_state.renderer;
	SDL_SetRenderDrawColor(renderer, 0, 0, 0, SDL_ALPHA_OPAQUE);
	SDL_RenderClear(renderer);
	for (int64_t index = 1; index <= jul_length(window_state.frame); index++) {
		JulValue shape = jul_get_element(window_state.frame, index);
		const JulText *type = jul_untag_text(jul_get_field(shape, JUL_TEXT(window_key_type)));
		if (jul_texts_equal(type, JUL_TEXT(window_text))) {
			window_draw_text(shape);
		}
		else if (jul_texts_equal(type, JUL_TEXT(window_image))) {
			window_draw_image(shape);
		}
		else {
			window_draw_rectangle(shape);
		}
	}
	SDL_RenderPresent(renderer);
}

static void window_press(const WindowButton *button) {
	/* Der Aufruf kann das Fenster schließen. */
	JUL_OWNED(function) JulFunction *onButtonPress = jul_retain_function(window_state.onButtonPress);
	JulValue name = jul_tag_text(button->name);
	jul_release_tagged(jul_call(onButtonPress, 1, &name));
}

static void window_click(int x, int y) {
	if (window_state.onClick.tag == JUL_TAG_EMPTY || x < 0 || y < 0 || x >= window_state.width || y >= window_state.height) {
		return;
	}
	/* Der Aufruf kann das Fenster schließen. */
	JUL_OWNED(function) JulFunction *onClick = jul_retain_function(jul_untag_function(window_state.onClick));
	JulValue position[] = { jul_tag_integer(x), jul_tag_integer(y) };
	jul_release_tagged(jul_call(onClick, 2, position));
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
		case SDL_MOUSEBUTTONDOWN:
			/* SDL hat die Stelle schon in die Einheiten des Bilds umgerechnet. */
			if (event->button.button == SDL_BUTTON_LEFT) {
				window_click(event->button.x, event->button.y);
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

static JulEmpty openWindow(JulText *title, JulValue width, JulValue height, JulFunction *onButtonPress, JulValue onClick) {
	if (window_state.window) {
		jul_abort_with("There is already an open window.");
	}
	SDL_SetMainReady();
	if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_GAMECONTROLLER)) {
		window_fail("SDL_Init");
	}
	if (TTF_Init()) {
		window_fail("TTF_Init");
	}
	/* Beim Verkleinern glatt statt gepixelt */
	SDL_SetHint(SDL_HINT_RENDER_SCALE_QUALITY, "linear");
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
	window_state.width = logicalWidth;
	window_state.height = logicalHeight;
	window_state.onButtonPress = jul_retain_function(onButtonPress);
	window_state.onClick = jul_retain_tagged(onClick);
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
	while (window_state.images) {
		window_remove_image(&window_state.images);
	}
	while (window_state.fonts) {
		WindowFont *font = window_state.fonts;
		window_state.fonts = font->next;
		TTF_CloseFont(font->font);
		free(font);
	}
	TTF_Quit();
	IMG_Quit();
	SDL_DestroyRenderer(window_state.renderer);
	SDL_DestroyWindow(window_state.window);
	window_state.window = NULL;
	window_state.renderer = NULL;
	SDL_Quit();
	jul_release_function(jul_take_function(&window_state.onButtonPress));
	jul_release_tagged(jul_take_tagged(&window_state.onClick));
	jul_release_tagged(jul_take_tagged(&window_state.frame));
	return JUL_EMPTY;
}
