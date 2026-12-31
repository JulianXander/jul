import { expect } from 'chai';
import { join } from 'path';
import { ParsedDocuments } from '../checker/checker.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { reportAtCaller } from '../test-util.js';
import { Platform } from '../util.js';
import { getBuildObstacle } from './build.js';

describe('Build', () => {
	describe('Was ein Ziel aufhält', () => {
		const typeError = 'a: Text = 1';
		const cycle = { 'cycle-a.jul': '(b) = import(§./cycle-b.jul§)\na = b', 'cycle-b.jul': '(a) = import(§./cycle-a.jul§)\nb = a' };
		/** Lädt web.jul und device.jul, die Einstiege zweier Ziele. */
		const expectObstacles = reportAtCaller((
			files: { [fileName: string]: string; },
			expected: { web: string | undefined; device: string | undefined; },
			webPlatform: Platform = 'browser',
		) => {
			const documents: ParsedDocuments = {};
			const host = createInMemoryHost(
				Object.fromEntries(Object.entries(files).map(([fileName, code]) => [join(fileName), code])),
				{ platforms: [webPlatform, 'linux/arm64'] });
			loadFile('web.jul', documents, host);
			loadFile('device.jul', documents, host);
			expect({
				web: getBuildObstacle({ platform: webPlatform, entryFilePath: 'web.jul' }, documents),
				device: getBuildObstacle({ platform: 'linux/arm64', entryFilePath: 'device.jul' }, documents),
			}).to.deep.equal(expected);
		});
		const nativeObstacle = 'native platforms need code without errors';
		const blockingObstacle = 'an error prevents the build';

		it('ohne Fehler nichts', () => {
			expectObstacles({ 'web.jul': 'a = 1', 'device.jul': 'a = 1' }, { web: undefined, device: undefined });
		});
		it('Ein Fehler hält ein natives Ziel auf, eines mit JS nicht', () => {
			expectObstacles({ 'web.jul': 'a = 1', 'device.jul': typeError }, { web: undefined, device: nativeObstacle });
		});
		it('Ein Fehler, den nur das andere Ziel erreicht, hält ein natives nicht auf', () => {
			expectObstacles({ 'web.jul': '(a) = import(§./view.jul§)\nb = a', 'view.jul': typeError, 'device.jul': 'a = 1' }, { web: undefined, device: undefined });
		});
		it('Ein Fehler in einer gemeinsamen Datei, auch über mehrere Importe', () => {
			expectObstacles({
				'web.jul': '(a) = import(§./logic.jul§)\nb = a',
				'device.jul': '(b) = import(§./view.jul§)\nc = b',
				'view.jul': '(a) = import(§./logic.jul§)\nb = a',
				'logic.jul': typeError,
			}, { web: undefined, device: nativeObstacle });
		});
		it('Eine Warnung hält nichts auf', () => {
			expectObstacles({ 'web.jul': 'a = 1', 'device.jul': 'f = (a: Integer) => a\nb = f(1 2)' }, { web: undefined, device: undefined });
		});
		it('Ein zyklischer Import hält nur das Ziel auf, das ihn erreicht', () => {
			expectObstacles({ ...cycle, 'web.jul': '(a) = import(§./cycle-a.jul§)\nc = a', 'device.jul': 'a = 1' }, { web: blockingObstacle, device: undefined });
		});
		it('Ein fehlender Einstieg hält nur sein Ziel auf', () => {
			expectObstacles({ 'device.jul': 'a = 1' }, { web: 'entry file web.jul not found', device: undefined });
		});
		it('Die Fassung zu native für ein anderes Ziel zählt nicht', () => {
			const files = {
				'web.jul': '(next) = import(§./number.jul§)\na = next()',
				'device.jul': '(next) = import(§./number.jul§)\na = next()',
				'number.jul': 'next = native(() ~> Integer)',
				'number.c': '',
				'number.ts': 'import \'./missing.js\';\nexport function next(): bigint { return 1n; }',
			};
			expectObstacles(files, { web: blockingObstacle, device: undefined });
			expectObstacles(files, { web: blockingObstacle, device: undefined }, 'node');
		});
	});
});
