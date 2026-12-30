#define SDL_MAIN_HANDLED
#include <SDL.h>

#define PROBE_WIDTH 640

static void probe_read(int x, int y, int width, int height, Uint8 *pixels) {
	SDL_Renderer *renderer = SDL_GetRenderer(SDL_GetWindowFromID(1));
	if (SDL_RenderReadPixels(renderer, &(SDL_Rect){ x, y, width, height }, SDL_PIXELFORMAT_RGB24, pixels, width * 3)) {
		jul_abort_with(SDL_GetError());
	}
}

static JulValue readPixel(JulValue x, JulValue y) {
	Uint8 pixel[3];
	probe_read((int)jul_clamp_integer(x), (int)jul_clamp_integer(y), 1, 1, pixel);
	return jul_tag_integer(pixel[0] * 1000000 + pixel[1] * 1000 + pixel[2]);
}

static JulValue probe_find_column(JulValue top, JulValue height, bool isLast) {
	int result = 0;
	for (int row = 0; row < jul_clamp_integer(height); row++) {
		Uint8 pixels[PROBE_WIDTH * 3];
		probe_read(0, (int)jul_clamp_integer(top) + row, PROBE_WIDTH, 1, pixels);
		for (int index = 0; index < PROBE_WIDTH * 3; index++) {
			int column = index / 3;
			if (pixels[index] && (!result || (isLast ? column > result : column < result))) {
				result = column;
			}
		}
	}
	return jul_tag_integer(result);
}

static JulValue findFirstColumn(JulValue top, JulValue height) {
	return probe_find_column(top, height, false);
}

static JulValue findLastColumn(JulValue top, JulValue height) {
	return probe_find_column(top, height, true);
}

static JulEmpty pressKey(JulText *name) {
	SDL_Event event = { .type = SDL_KEYDOWN };
	event.key.keysym.sym = SDL_GetKeyFromName(name->bytes);
	SDL_PushEvent(&event);
	/* Gehalten: SDL wiederholt das Ereignis, es ist aber kein neuer Druck. */
	event.key.repeat = 1;
	SDL_PushEvent(&event);
	return JUL_EMPTY;
}

static JulEmpty pressControllerButton(JulText *name) {
	SDL_Event event = { .type = SDL_CONTROLLERBUTTONDOWN };
	event.cbutton.button = (Uint8)SDL_GameControllerGetButtonFromString(name->bytes);
	SDL_PushEvent(&event);
	return JUL_EMPTY;
}

static JulEmpty probe_click(JulValue x, JulValue y, Uint8 button) {
	SDL_Event event = { .type = SDL_MOUSEBUTTONDOWN };
	event.button.windowID = 1;
	event.button.button = button;
	event.button.x = (Sint32)jul_clamp_integer(x);
	event.button.y = (Sint32)jul_clamp_integer(y);
	SDL_PushEvent(&event);
	return JUL_EMPTY;
}

static JulEmpty click(JulValue x, JulValue y) {
	return probe_click(x, y, SDL_BUTTON_LEFT);
}

static JulEmpty clickRight(JulValue x, JulValue y) {
	return probe_click(x, y, SDL_BUTTON_RIGHT);
}

static JulEmpty resizeWindow(JulValue width, JulValue height) {
	SDL_SetWindowSize(SDL_GetWindowFromID(1), (int)jul_clamp_integer(width), (int)jul_clamp_integer(height));
	return JUL_EMPTY;
}

static JulEmpty quit(void) {
	SDL_PushEvent(&(SDL_Event){ .type = SDL_QUIT });
	return JUL_EMPTY;
}

static JulEmpty saveImage(JulText *path) {
	SDL_Surface *surface = SDL_CreateRGBSurfaceWithFormat(0, 4, 4, 24, SDL_PIXELFORMAT_RGB24);
	SDL_FillRect(surface, NULL, SDL_MapRGB(surface->format, 0, 200, 0));
	SDL_SaveBMP(surface, path->bytes);
	SDL_FreeSurface(surface);
	return JUL_EMPTY;
}
