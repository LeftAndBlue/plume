/**
 * 全文逐行扫描共用的行索引：texts[n - 1] 是第 n 行文本，starts[n - 1] 是它的起点。
 *
 * 表格、围栏、大纲、章节折叠和块装饰每次按键都要从头扫一遍；各自 doc.line(i)
 * 走 rope 查找，合起来是一次扫描的数倍。这里按不可变 Text 用一次 iterLines 建好，
 * 同一版文档的所有扫描器共用。没有 iterLines 的测试替身退回 doc.line(n)。
 */
const cache = new WeakMap();

export function getLineIndex(doc) {
  let index = cache.get(doc);
  if (index) return index;
  const texts = [];
  const starts = [];
  if (typeof doc.iterLines === 'function') {
    let pos = 0;
    for (const iter = doc.iterLines(); !iter.next().done; ) {
      texts.push(iter.value);
      starts.push(pos);
      pos += iter.value.length + 1;
    }
  } else {
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      texts.push(line.text);
      starts.push(line.from);
    }
  }
  index = { texts, starts };
  cache.set(doc, index);
  return index;
}

/** 与 Text.line(n) 同字段的普通对象，给需要把整行交出去的扫描器用。 */
export function lineOf(index, n) {
  const from = index.starts[n - 1];
  const text = index.texts[n - 1];
  return { from, to: from + text.length, number: n, text };
}
