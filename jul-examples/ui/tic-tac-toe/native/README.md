# Tic Tac Toe für den Handheld

Dasselbe Spiel mit eigener Oberfläche für 640×480, als natives Programm für Windows und für Linux auf arm64, etwa einen R36S mit
ArkOS. Gebaut wird im Ordner darüber, zusammen mit der Fassung für den Browser. Die nativen Ziele brauchen Zig (`JUL_ZIG`) und SDL2, SDL2_ttf und SDL2_image (`JUL_NATIVE_LIBRARIES`).

- **Windows:** `../out/windows-x64/program.exe`. Ein Klick setzt. Mit der Tastatur: Pfeiltasten wählen, Enter setzt, F1 beginnt neu, F2 beendet.
- **Handheld:** den Inhalt von `../ports` in den Ordner `ports` auf der Speicherkarte kopieren. Danach steht „Tic Tac Toe“ im
  Menü „Ports“. Was beim Start passiert, steht in `ports/tictactoe/log.txt`. Fehlt dem System eine Bibliothek (`not found`
  in der Liste), kommt sie nach `ports/tictactoe/libs.aarch64`.
