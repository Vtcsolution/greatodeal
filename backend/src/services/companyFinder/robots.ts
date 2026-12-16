/** Minimal robots.txt reader: may our reader fetch this path? */

const OUR_AGENT = 'greatodealcompanyfinder';

interface Rule {
  allow: boolean;
  pattern: string;
}

function rulesFor(robotsTxt: string): Rule[] {
  const groups: Array<{ agents: string[]; rules: Rule[] }> = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === 'allow' || field === 'disallow') && current) {
      if (value) current.rules.push({ allow: field === 'allow', pattern: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }

  const own = groups.filter((g) => g.agents.some((a) => a !== '*' && a.length > 2 && OUR_AGENT.includes(a)));
  const chosen = own.length > 0 ? own : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`).test(path);
}

/** True when robots.txt lets us read `path` (path plus query, starting with "/"). */
export function robotsAllows(robotsTxt: string, path: string): boolean {
  let verdict = true;
  let longest = -1;
  for (const rule of rulesFor(robotsTxt)) {
    if (!matches(rule.pattern, path)) continue;
    const length = rule.pattern.length;
    // The longest matching rule wins; on a tie, Allow wins.
    if (length > longest || (length === longest && rule.allow)) {
      longest = length;
      verdict = rule.allow;
    }
  }
  return verdict;
}
