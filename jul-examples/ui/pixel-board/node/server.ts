import { readFileSync } from 'node:fs';
import { createServer, ServerResponse } from 'node:http';

/** Die offenen Verbindungen, an die neue Nachrichten gehen */
const clients = new Set<ServerResponse>();

export function broadcast(message: string): void {
	clients.forEach(client => sendEvent(client, message));
}

function sendEvent(client: ServerResponse, message: string): void {
	client.write(`data: ${message}\n\n`);
}

/** Die Pfade gelten ab dem Projektordner, der Server wird darin gestartet. */
const files: { [path: string]: [string, string]; } = {
	'/': ['browser/index.html', 'text/html; charset=utf-8'],
	'/bundle.js': ['out/browser/bundle.js', 'text/javascript'],
};

export function startServer(
	port: number,
	getSnapshot: () => string,
	onAction: (body: string) => void,
): void {
	createServer((request, response) => {
		if (request.url === '/events') {
			response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
			// Erst der ganze Stand, dann kommen die Änderungen in ihrer Reihenfolge.
			sendEvent(response, getSnapshot());
			clients.add(response);
			request.on('close', () => clients.delete(response));
			return;
		}
		if (request.url === '/action' && request.method === 'POST') {
			let body = '';
			request.on('data', chunk => {
				body += chunk;
				// Eine Aktion ist klein, alles andere wird abgebrochen.
				if (body.length > 1000) {
					request.destroy();
				}
			});
			request.on('end', () => {
				onAction(body);
				response.writeHead(204);
				response.end();
			});
			return;
		}
		const file = files[request.url ?? ''];
		if (!file) {
			response.writeHead(404);
			response.end();
			return;
		}
		response.writeHead(200, { 'content-type': file[1] });
		response.end(readFileSync(file[0]));
	}).listen(port);
	console.log(`http://localhost:${port}`);
}
