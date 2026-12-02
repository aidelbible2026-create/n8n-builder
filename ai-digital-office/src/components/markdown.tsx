import type { ReactNode } from 'react';

/** Tiny, safe Markdown renderer (headings, lists, tables, code, quotes, bold/italic/code/links). No HTML injection. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      out.push(<pre key={k++}><code>{buf.join('\n')}</code></pre>);
      continue;
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const T = (`h${Math.min(4, h[1].length + 1)}`) as 'h2'; out.push(<T key={k++}>{inline(h[2])}</T>); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      out.push(<table key={k++}><thead><tr>{rows[0]?.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{c.split('<br>').map((x, xi) => <span key={xi}>{inline(x)}{xi < c.split('<br>').length - 1 && <br />}</span>)}</td>)}</tr>)}</tbody></table>);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(ordered ? <ol key={k++}>{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol> : <ul key={k++}>{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>);
      continue;
    }
    if (l.startsWith('>')) { out.push(<blockquote key={k++}>{inline(l.replace(/^>\s?/, ''))}</blockquote>); i++; continue; }
    if (/^---+$/.test(l.trim())) { out.push(<hr key={k++} />); i++; continue; }
    if (!l.trim()) { i++; continue; }
    out.push(<p key={k++}>{inline(l)}</p>);
    i++;
  }
  return <div className="md">{out}</div>;
}

function inline(s: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:[^)]+)\)|\*[^*]+\*)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) parts.push(<b key={k++}>{t.slice(2, -2)}</b>);
    else if (t.startsWith('`')) parts.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('[')) { const mm = t.match(/^\[([^\]]+)\]\((.+)\)$/)!; parts.push(<a key={k++} href={mm[2]} target="_blank" rel="noreferrer noopener">{mm[1]}</a>); }
    else parts.push(<i key={k++}>{t.slice(1, -1)}</i>);
    last = m.index + t.length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return parts;
}
