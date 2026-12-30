export function startDevice(eventCount: bigint, onEvent: (event: bigint) => unknown): void {
	let event = 0n;
	const interval = setInterval(() => {
		event++;
		if (event === eventCount) {
			clearInterval(interval);
		}
		onEvent(event);
	}, 50);
}
