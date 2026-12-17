/**
 * Splits the alias into three fragments so no raw address (or `mailto:`) is ever serialised into dist/.
 * src/scripts/email-popover.ts reassembles them in the browser, on click only.
 */
export function splitEmail(alias: string) {
  const at = alias.lastIndexOf('@');
  const dot = alias.lastIndexOf('.');
  if (at < 1 || dot < at) throw new Error('emailAlias must look like name@domain.tld');
  return { u: alias.slice(0, at), d: alias.slice(at + 1, dot), t: alias.slice(dot + 1) };
}
