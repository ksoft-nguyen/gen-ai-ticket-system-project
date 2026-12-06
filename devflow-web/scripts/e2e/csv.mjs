/** RFC 4180 parser: handles quoted commas/newlines, escaped quotes and CRLF. */
export function parseCsv(source) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else cell += char;
    } else if (char === '"') {
      if (cell || closed) throw Error("Invalid CSV quoting");
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
      closed = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      closed = false;
    } else {
      if (closed) throw Error("Unexpected text after CSV quote");
      cell += char;
    }
  }
  if (quoted) throw Error("Unclosed CSV quote");
  if (cell || row.length || closed) {
    row.push(cell);
    rows.push(row);
  }
  const headers = rows.shift();
  if (!headers || new Set(headers).size !== headers.length)
    throw Error("Invalid CSV headers");
  return rows.map((values) => {
    if (values.length !== headers.length)
      throw Error("Inconsistent CSV columns");
    return Object.fromEntries(headers.map((name, i) => [name, values[i]]));
  });
}
