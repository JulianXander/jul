type Listener = (sender: any, event: string) => void;
const listeners: Listener[] = [];
(globalThis as any).emit = (sender: any, event: string) => {
  listeners.forEach(listener => {
    listener(sender, event);
  });
}

export function subscribeEvent(listener: Listener): void {
  listeners.push(listener);
}

export function removeParent(element: any): void {
  document.body.removeChild(element.parentElement);
}

export function addHtml(html: string): void {
  document.body.insertAdjacentHTML('beforeend', html);
}