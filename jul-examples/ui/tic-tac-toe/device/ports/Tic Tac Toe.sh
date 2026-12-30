#!/bin/bash
# Startet das Programm im Ordner tictactoe neben diesem Skript. Die Ausgabe steht danach dort in log.txt.
cd "$(dirname "$(readlink -f "$0")")/tictactoe" || exit 1
exec > log.txt 2>&1
date

# Von PortMaster kommen die Belegung der Tasten und Anpassungen für das jeweilige System.
for controlfolder in /opt/system/Tools/PortMaster /opt/tools/PortMaster "${XDG_DATA_HOME:-$HOME/.local/share}/PortMaster" /roms/ports/PortMaster; do
	if [ -f "$controlfolder/control.txt" ]; then
		source "$controlfolder/control.txt"
		[ -f "$controlfolder/mod_${CFW_NAME}.txt" ] && source "$controlfolder/mod_${CFW_NAME}.txt"
		get_controls
		export SDL_GAMECONTROLLERCONFIG="$sdl_controllerconfig"
		hasPortMaster=1
		echo "PortMaster: $controlfolder, System: $CFW_NAME"
		break
	fi
done
[ -n "$hasPortMaster" ] || echo "PortMaster nicht gefunden, SDL kennt die Tasten vielleicht nicht"

$ESUDO chmod +x ./program
export LD_LIBRARY_PATH="$PWD/libs.aarch64:$LD_LIBRARY_PATH"
uname -srm
echo "Gebundene Bibliotheken:"
ldd ./program

if [ -n "$hasPortMaster" ]; then
	# Beendet das Programm mit select + start, falls es hängt.
	$GPTOKEYB "program" &
	pm_platform_helper "$PWD/program"
fi

echo "Start"
./program
echo "Exit-Code $?"
[ -n "$hasPortMaster" ] && pm_finish
