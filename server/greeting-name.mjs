/**
 * The first name an email greets a person by ("Hi Michael,"), or null when the name gives no safe one: only letters, an apostrophe or a
 * hyphen, up to 40 characters, and a name typed all in capitals or all in lower case is written as a name. Shared by the cold email
 * replies (outreach/replies.mjs) and the customer emails (agents/accounts/executor.mjs), so neither greets "Hi <b>," or "Hi DR.,".
 */
export function greetingName(value) {
  const name = String(value ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[A-Za-z][A-Za-z'-]{0,39}$/.test(name)) return null;
  return name === name.toUpperCase() || name === name.toLowerCase() ? name.charAt(0).toUpperCase() + name.slice(1).toLowerCase() : name;
}
