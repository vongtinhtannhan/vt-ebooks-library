// One Escape listener for every dialog and menu: only the most recently opened one reacts.
const layers: (() => void)[] = [];

export function pushEscapeLayer(close: () => void): () => void {
  layers.push(close);
  return () => {
    const index = layers.lastIndexOf(close);
    if (index >= 0) layers.splice(index, 1);
  };
}

export function handleEscape(): boolean {
  const top = layers[layers.length - 1];
  if (!top) return false;
  top();
  return true;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && handleEscape()) event.preventDefault();
  });
}
