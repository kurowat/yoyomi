CC ?= gcc
PKG = gtk+-3.0 webkit2gtk-4.1 sqlite3 json-glib-1.0 libsoup-3.0
CFLAGS = -Wall -Wextra -O2 -g $(shell pkg-config --cflags $(PKG)) -Isrc
LDLIBS = $(shell pkg-config --libs $(PKG)) -lm
SRC = $(wildcard src/*.c)
OBJ = $(patsubst src/%.c,build/%.o,$(SRC))
BIN = reading-manager

all: $(BIN)

EMBEDDED = ../icon.svg ../index.html ../css/style.css $(wildcard ../js/*.js) icons/reading-manager.png

build/resources.c: resources.xml $(EMBEDDED)
	@mkdir -p build
	glib-compile-resources --target=build/resources.c --generate-source resources.xml

build/%.o: src/%.c build/resources.c
	@mkdir -p build
	$(CC) $(CFLAGS) -c $< -o $@

$(BIN): $(OBJ) build/resources.o
	$(CC) $(OBJ) build/resources.o $(LDLIBS) -o $@

install: $(BIN)
	mkdir -p ~/.local/bin ~/.local/share/applications ~/.local/share/icons/hicolor/512x512/apps
	cp $(BIN) ~/.local/bin/reading-manager
	cp reading-manager.desktop ~/.local/share/applications/
	cp icons/reading-manager.png ~/.local/share/icons/hicolor/512x512/apps/reading-manager.png
	gtk-update-icon-cache -f ~/.local/share/icons/hicolor 2>/dev/null || true

clean:
	rm -rf build $(BIN)

test: build/test_db
	./build/test_db

build/test_db: tests/test_db.c src/db.c src/series.c src/lookup.c src/jsonutil.c src/dataio.c src/bridge.c
	@mkdir -p build
	$(CC) $(CFLAGS) -Isrc $^ $(LDLIBS) -o $@

leak-test: build/test_db_asan
	ASAN_OPTIONS=detect_leaks=1 ./build/test_db_asan

build/test_db_asan: tests/test_db.c src/db.c src/series.c src/lookup.c src/jsonutil.c src/dataio.c src/bridge.c
	@mkdir -p build
	$(CC) $(CFLAGS) -fsanitize=address,undefined -Isrc $^ $(LDLIBS) -o $@

.PHONY: all clean install test leak-test
