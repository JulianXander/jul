import { readFileSync } from 'fs';
import { relative } from 'path';
import { parseTodoComments, TodoComment } from '../parser/comment-directives.js';
import { colorize, ConsoleColor } from './console-output.js';
import { findJulFiles } from './source-files.js';

/**
 * Listet die #TODO-Kommentare aller *.jul unterhalb von rootFolder, mit denselben Ausnahmen wie
 * findTestFiles. Die Positionen stehen im Format der Fehlerausgabe, das Terminals wie das von VS Code
 * als Link erkennen.
 */
export function listTodos(rootFolder: string, outputFolderPaths: string[]): void {
	const todos = findJulFiles(rootFolder, outputFolderPaths).flatMap(filePath => {
		const rows = readFileSync(filePath, 'utf8').split('\n');
		return parseTodoComments(rows).map(todo => ({
			filePath: relative(process.cwd(), filePath),
			todo: todo,
		}));
	});
	console.log(formatTodoList(todos));
}

export function formatTodoList(todos: readonly { filePath: string; todo: TodoComment; }[]): string {
	if (!todos.length) {
		return 'no #TODO comments found';
	}
	const lines = todos.map(({ filePath, todo }) => {
		const position = colorize(`${filePath}:${todo.rowIndex + 1}:${todo.columnIndex + 1}`, ConsoleColor.cyan);
		return todo.text
			? `${position}  ${todo.text}`
			: position;
	});
	const fileCount = new Set(todos.map(({ filePath }) => filePath)).size;
	lines.push(`${todos.length} ${todos.length === 1 ? 'TODO' : 'TODOs'} in ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
	return lines.join('\n');
}
