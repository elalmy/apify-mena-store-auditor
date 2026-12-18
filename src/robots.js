export const AI_BOT_AGENTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'Googlebot',
];

/**
 * Parses a robots.txt file into grouped User-agent rule blocks and Sitemap URLs.
 */
export function parseRobotsTxt(content) {
  const groups = [];
  const sitemaps = [];
  const seenSitemaps = new Set();

  if (!content || typeof content !== 'string') {
    return { groups, sitemaps };
  }

  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  let currentGroup = null;
  let seenRuleInGroup = false;

  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf('#');
    const cleaned = (commentIdx === -1 ? rawLine : rawLine.slice(0, commentIdx)).trim();
    if (!cleaned) continue;

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx === -1) continue;

    const field = cleaned.slice(0, colonIdx).trim().toLowerCase();
    const value = cleaned.slice(colonIdx + 1).trim();

    if (field === 'user-agent') {
      if (!value) continue;
      if (!currentGroup || seenRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenRuleInGroup = false;
      }
      currentGroup.agents.push(value.toLowerCase());
    } else if (field === 'allow' || field === 'disallow') {
      if (!currentGroup) continue;
      seenRuleInGroup = true;
      // An empty Disallow directive means allow all paths per robots.txt convention.
      if (value === '') continue;
      currentGroup.rules.push({ type: field, pattern: value });
    } else if (field === 'sitemap') {
      if (value && /^https?:\/\//i.test(value) && !seenSitemaps.has(value)) {
        seenSitemaps.add(value);
        sitemaps.push(value);
      }
    }
  }

  return { groups, sitemaps };
}

function escapeRegex(str) {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPattern(pattern, targetPath) {
  const anchoredEnd = pattern.endsWith('$');
  const body = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const regexBody = body.split('*').map(escapeRegex).join('.*');
  const regex = new RegExp(`^${regexBody}${anchoredEnd ? '$' : ''}`);
  return regex.test(targetPath);
}

function selectRulesForAgent(parsed, agentToken) {
  const token = String(agentToken || '*').toLowerCase();
  let bestSpecificLen = 0;
  let specificRules = [];
  let matchedSpecificAgent = null;
  const wildcardRules = [];

  for (const group of parsed.groups) {
    let groupMatchesWildcard = false;
    let groupBestLen = 0;
    let groupBestAgent = null;

    for (const agent of group.agents) {
      if (agent === '*') {
        groupMatchesWildcard = true;
      } else if (token.startsWith(agent)) {
        if (agent.length > groupBestLen) {
          groupBestLen = agent.length;
          groupBestAgent = agent;
        }
      }
    }

    if (groupBestLen > 0) {
      if (groupBestLen > bestSpecificLen) {
        bestSpecificLen = groupBestLen;
        specificRules = [...group.rules];
        matchedSpecificAgent = groupBestAgent;
      } else if (groupBestLen === bestSpecificLen) {
        specificRules.push(...group.rules);
      }
    }

    if (groupMatchesWildcard) {
      wildcardRules.push(...group.rules);
    }
  }

  if (bestSpecificLen > 0) {
    return {
      rules: specificRules,
      hasSpecificGroup: true,
      matchedAgent: matchedSpecificAgent,
    };
  }

  return {
    rules: wildcardRules,
    hasSpecificGroup: false,
    matchedAgent: wildcardRules.length > 0 ? '*' : null,
  };
}

/**
 * Evaluates whether `pathAndQuery` is allowed for `userAgentToken` using longest-match
 * precedence (ties favor `allow`).
 */
export function isPathAllowed(parsed, pathAndQuery = '/', userAgentToken = 'MENAStoreAuditor') {
  if (!parsed || !Array.isArray(parsed.groups) || parsed.groups.length === 0) {
    return { allowed: true, matchedAgent: null, matchedRule: null, hasSpecificGroup: false };
  }

  const normalizedPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const { rules, hasSpecificGroup, matchedAgent } = selectRulesForAgent(parsed, userAgentToken);

  let winningRule = null;
  for (const rule of rules) {
    if (!matchesPattern(rule.pattern, normalizedPath)) continue;
    if (!winningRule) {
      winningRule = rule;
      continue;
    }
    if (rule.pattern.length > winningRule.pattern.length) {
      winningRule = rule;
    } else if (rule.pattern.length === winningRule.pattern.length && rule.type === 'allow') {
      winningRule = rule;
    }
  }

  if (!winningRule) {
    return { allowed: true, matchedAgent, matchedRule: null, hasSpecificGroup };
  }

  return {
    allowed: winningRule.type === 'allow',
    matchedAgent,
    matchedRule: winningRule,
    hasSpecificGroup,
  };
}

/**
 * Returns explicit robots.txt status ("allowed" | "disallowed" | "not_mentioned")
 * for tracked AI crawlers and Googlebot.
 */
export function getAiBotStatuses(parsed) {
  const statuses = {};
  for (const bot of AI_BOT_AGENTS) {
    if (!parsed) {
      statuses[bot] = 'not_mentioned';
      continue;
    }
    const { hasSpecificGroup } = selectRulesForAgent(parsed, bot);
    if (!hasSpecificGroup) {
      statuses[bot] = 'not_mentioned';
      continue;
    }
    const check = isPathAllowed(parsed, '/', bot);
    statuses[bot] = check.allowed ? 'allowed' : 'disallowed';
  }
  return statuses;
}
