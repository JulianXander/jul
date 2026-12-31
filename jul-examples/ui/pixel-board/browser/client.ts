export function connect(onMessage: (data: string) => void): void {
	// Nach einem Abbruch verbindet EventSource selbst neu, der Server schickt dann wieder die ganze Fläche.
	new EventSource('/events').onmessage = event => onMessage(event.data);
}

export function sendAction(body: string): void {
	fetch('/action', { method: 'POST', body: body });
}

export function addCell(onClick: () => void): HTMLElement {
	return addButton('board', '', onClick);
}

export function addButton(containerId: string, label: string, onClick: () => void): HTMLElement {
	const button = document.createElement('button');
	button.textContent = label;
	button.addEventListener('click', onClick);
	document.getElementById(containerId)!.append(button);
	return button;
}

export function setColor(element: HTMLElement, color: string): void {
	element.style.background = color;
}

export function setPressed(element: HTMLElement, pressed: boolean): void {
	element.setAttribute('aria-pressed', String(pressed));
}

export function setText(id: string, text: string): void {
	document.getElementById(id)!.textContent = text;
}
