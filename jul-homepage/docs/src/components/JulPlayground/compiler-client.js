/**
 * Ein Compiler-Worker für alle Playgrounds, er bleibt beim Seitenwechsel bestehen.
 * Nachrichten siehe compiler.worker.js.
 */

let compilerWorker;
let nextRequestId = 1;
const pendingRequests = new Map();

function getWorker() {
	if (!compilerWorker) {
		compilerWorker = new Worker(new URL('./compiler.worker.js', import.meta.url));
		compilerWorker.onmessage = ({ data }) => {
			pendingRequests.get(data.id)?.(data);
			pendingRequests.delete(data.id);
		};
	}
	return compilerWorker;
}

/**
 * @returns die Antwort des Workers
 */
export function requestCompiler(message) {
	const worker = getWorker();
	const id = nextRequestId++;
	return new Promise(resolve => {
		pendingRequests.set(id, resolve);
		worker.postMessage({ ...message, id: id });
	});
}

/**
 * Für Nachrichten ohne Antwort.
 */
export function notifyCompiler(message) {
	getWorker().postMessage(message);
}
