import { existsSync, readFileSync, realpathSync } from 'fs';
import { delimiter, join } from 'path';

/**
 * Die cli.js hinter dem global installierten jul. Gestartet wird sie direkt mit node statt über
 * das Shim: Unter Windows ist jul ein .cmd, das nur über die Shell läuft, und dort müsste jedes
 * Argument (Testnamen mit Leerzeichen) von Hand gequotet werden. Der Debugger bekommt sie als
 * program.
 */
export function findGlobalJulCli(): string | undefined {
	for (const folder of (process.env.PATH ?? '').split(delimiter)) {
		if (!folder) {
			continue;
		}
		if (process.platform === 'win32') {
			// Das Shim von npm i -g liegt neben dem node_modules der globalen Pakete.
			const packageFolder = join(folder, 'node_modules', 'jul-compiler');
			const packagePath = join(packageFolder, 'package.json');
			if (existsSync(join(folder, 'jul.cmd')) && existsSync(packagePath)) {
				const { bin } = JSON.parse(readFileSync(packagePath, 'utf8')) as { bin: { jul: string; }; };
				return join(packageFolder, bin.jul);
			}
		}
		else {
			// Sonst ist jul ein Symlink auf die cli.js.
			const binPath = join(folder, 'jul');
			if (existsSync(binPath)) {
				return realpathSync(binPath);
			}
		}
	}
	return undefined;
}
