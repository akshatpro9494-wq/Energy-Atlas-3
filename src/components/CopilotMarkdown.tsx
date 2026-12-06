import React from 'react';

interface CopilotMarkdownProps {
  content: string;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isNumericCell(text: string): boolean {
  const cleaned = text.replace(/\*\*/g, '').replace(/`/g, '').trim();
  return /^[+-]?(?:₹|rs\.?\s*)?[0-9][0-9,]*(?:\.[0-9]+)?(?:\s*(?:kwh|kwh\/d|kwh\/day|kwh\/mo|w|%|kg|t|co₂e|co2e|days?|h|hrs?))?$/i.test(
    cleaned
  );
}

/**
 * Pure-React inline Markdown renderer — strictly avoids raw HTML injection.
 * Supports bold (**...**), italic (*...*), inline code (`...`), and safe http(s) links.
 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(([^)\s]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (match[1]) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="px-1.5 py-0.5 rounded bg-[#F4F3EC] border border-[#D8DED3] font-mono text-[11.5px] text-[#193C31] tabular-nums"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (match[2]) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-[#193C31]">
          {renderInline(token.slice(2, -2), `${keyPrefix}-bi-${idx}`)}
        </strong>
      );
    } else if (match[3]) {
      nodes.push(
        <em key={`${keyPrefix}-e-${idx}`} className="italic text-[#222925]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (match[4]) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch && isSafeExternalUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${idx}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#193C31] underline underline-offset-2 decoration-[#648575] hover:decoration-[#193C31]"
          >
            {linkMatch[1]}
          </a>
        );
      } else if (linkMatch) {
        nodes.push(linkMatch[1]);
      } else {
        nodes.push(token);
      }
    }

    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseAlignments(line: string): Array<'left' | 'right' | 'center'> {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

/**
 * Accessible, XSS-safe, zero-dependency Markdown renderer styled for Energy Atlas 2.0.
 */
export const CopilotMarkdown: React.FC<CopilotMarkdownProps> = React.memo(({ content }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```
      blocks.push(
        <pre
          key={`pre-${i}`}
          className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC] p-3 overflow-x-auto text-[11.5px] leading-relaxed font-mono text-[#193C31]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-t border-[#D8DED3] my-2.5" />);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'text-[15px] font-semibold text-[#193C31] pt-1.5'
          : level === 2
            ? 'text-[14px] font-semibold text-[#193C31] pt-1.5'
            : 'text-[13px] font-semibold text-[#193C31] pt-1';
      blocks.push(
        <p key={`h-${i}`} role="heading" aria-level={Math.min(6, level + 2)} className={cls}>
          {renderInline(text, `h-${i}`)}
        </p>
      );
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = parseAlignments(lines[i + 1]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes('|')) break;
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          role="region"
          aria-label="Analysis table"
          tabIndex={0}
          className="overflow-x-auto rounded-xl border border-[#D8DED3] bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31]"
        >
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[#F4F3EC] border-b border-[#D8DED3]">
                {headers.map((h, ci) => {
                  const align = alignments[ci] ?? 'left';
                  return (
                    <th
                      key={ci}
                      scope="col"
                      className={`px-2.5 py-2 font-semibold text-[#193C31] whitespace-nowrap ${
                        align === 'right'
                          ? 'text-right'
                          : align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      }`}
                    >
                      {renderInline(h, `th-${i}-${ci}`)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D8DED3]/70">
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-[#F4F3EC]/50 transition-colors">
                  {headers.map((_, ci) => {
                    const cell = row[ci] ?? '';
                    const numeric = isNumericCell(cell);
                    const align =
                      alignments[ci] === 'right' || (alignments[ci] === 'left' && numeric)
                        ? 'right'
                        : alignments[ci] ?? 'left';
                    return (
                      <td
                        key={ci}
                        className={`px-2.5 py-1.5 text-[#222925] align-top ${
                          numeric ? 'font-mono text-[11.5px] tabular-nums whitespace-nowrap' : ''
                        } ${
                          align === 'right'
                            ? 'text-right'
                            : align === 'center'
                              ? 'text-center'
                              : 'text-left'
                        }`}
                      >
                        {renderInline(cell, `td-${i}-${ri}-${ci}`)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-[#648575] bg-[#F4F3EC]/70 rounded-r-lg px-3 py-2 text-[12.5px] text-[#586B60] space-y-1"
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `bq-${i}-${qi}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${i}`}
          className="list-disc pl-4 space-y-1 text-[13px] leading-relaxed text-[#222925] marker:text-[#648575]"
        >
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `ul-${i}-${ii}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className="list-decimal pl-4 space-y-1 text-[13px] leading-relaxed text-[#222925] marker:text-[#193C31] marker:font-medium"
        >
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `ol-${i}-${ii}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (consume consecutive plain text lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('#') ||
        cur.startsWith('>') ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-[13px] leading-relaxed text-[#222925]">
        {renderInline(paraLines.join(' '), `p-${i}`)}
      </p>
    );
  }

  return <div className="space-y-2.5 break-words">{blocks}</div>;
});

CopilotMarkdown.displayName = 'CopilotMarkdown';
