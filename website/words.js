// Splits a headline into words so that style.css can bring them in one after another.
for (const line of document.querySelectorAll('[data-words]')) {
  const words = line.textContent.trim().split(/\s+/);
  line.replaceChildren(...words.flatMap((word, index) => {
    const outer = document.createElement('span');
    const inner = document.createElement('span');
    outer.className = 'word';
    inner.style.setProperty('--i', index);
    inner.textContent = word;
    outer.append(inner);
    return index ? [' ', outer] : [outer];
  }));
}
