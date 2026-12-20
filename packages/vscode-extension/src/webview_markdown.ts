/**
 * বাংলা মন্তব্য (#512 VS Code WebView): assistant উত্তর আগে `textContent`-এ plain text — code block,
 * heading, list সব একাকার। এই renderer নিরাপদ markdown subset বানায় **শুধু createElement + textContent**
 * দিয়ে; innerHTML/insertAdjacentHTML কখনও নয়, তাই মডেলের আউটপুটে `<script>`/`<img onerror>` থাকলেও
 * তা নিছক টেক্সট। Subset: ``` fenced code, `inline code`, **bold**, #/##/### heading, dash/star/number list, অনুচ্ছেদ।
 *
 * গুরুত্বপূর্ণ: ফাংশনটি `Function#toString()` দিয়ে WebView script-এ ইনজেক্ট হয় — তাই সম্পূর্ণ
 * self-contained থাকতে হবে (বাইরের import/constant/helper নয়)।
 */
export function renderSafeMarkdown(
  doc: Pick<Document, 'createElement' | 'createTextNode'>,
  container: HTMLElement,
  source: string
): void {
  const tick = String.fromCharCode(96);
  const fence = tick + tick + tick;
  const newline = String.fromCharCode(10);
  const headingRe = /^(#{1,3})[ \t]+(.+)$/;
  const listRe = /^[ \t]*(?:[-*+]|[0-9]+[.)])[ \t]+(.*)$/;
  const orderedRe = /^[ \t]*[0-9]+[.)][ \t]+/;
  const inlineRe = new RegExp('(' + tick + '[^' + tick + ']+' + tick + '|[*][*][^*]+[*][*])', 'g');

  const appendInline = (parent: HTMLElement, text: string): void => {
    for (const part of text.split(inlineRe)) {
      if (!part) continue;
      if (part.length > 2 && part.startsWith(tick) && part.endsWith(tick)) {
        const code = doc.createElement('code');
        code.textContent = part.slice(1, -1);
        parent.appendChild(code);
      } else if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
        const strong = doc.createElement('strong');
        strong.textContent = part.slice(2, -2);
        parent.appendChild(strong);
      } else {
        parent.appendChild(doc.createTextNode(part));
      }
    }
  };

  const isBlockStart = (line: string): boolean =>
    line.trim().startsWith(fence) || headingRe.test(line) || listRe.test(line);

  const lines = String(source ?? '').split(newline);
  let list: HTMLElement | null = null;
  let listOrdered = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith(fence)) {
      list = null;
      const lang = trimmed
        .slice(3)
        .trim()
        .replace(/[^A-Za-z0-9+#.-]/g, '')
        .slice(0, 24);
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        body.push(lines[i]);
        i++;
      }
      i++; // closing fence (না থাকলেও শেষ পর্যন্ত code হিসেবে দেখায় — streaming-safe)
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      if (lang) pre.setAttribute('data-lang', lang);
      code.textContent = body.join(newline);
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    const heading = headingRe.exec(line);
    if (heading) {
      list = null;
      // panel-এর ভিতরে document outline-এর নিচের স্তর: h3–h5
      const h = doc.createElement('h' + String(heading[1].length + 2));
      appendInline(h, heading[2]);
      container.appendChild(h);
      i++;
      continue;
    }

    const item = listRe.exec(line);
    if (item) {
      const ordered = orderedRe.test(line);
      if (!list || listOrdered !== ordered) {
        list = doc.createElement(ordered ? 'ol' : 'ul');
        listOrdered = ordered;
        container.appendChild(list);
      }
      const li = doc.createElement('li');
      appendInline(li, item[1]);
      list.appendChild(li);
      i++;
      continue;
    }

    list = null;
    if (!trimmed) {
      i++;
      continue;
    }

    const paragraph: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    const p = doc.createElement('p');
    appendInline(p, paragraph.join(newline));
    container.appendChild(p);
  }
}
