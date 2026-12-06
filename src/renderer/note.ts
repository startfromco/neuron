const pad = (n: number) => String(n).padStart(2, '0');

/** The Frontmatter a new Note is written with: `created` as local date, time and offset (spec section 5). */
export function created(d: Date) {
  const offset = -d.getTimezoneOffset();
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `---\ncreated: ${date}T${time}${zone}\n---\n`;
}
