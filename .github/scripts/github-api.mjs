const API = "https://api.github.com";

export function nextLink(header) {
  if (!header) return null;
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Minimal GitHub REST client for issue and label writes.
 * GET requests retry on rate limits and 5xx. Mutations do not retry.
 */
export function createGitHub({ token, repository, fetchImpl = fetch, sleep = defaultSleep }) {
  if (!token) throw new Error("GITHUB_TOKEN is required");
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository || "")) {
    throw new Error(`Invalid repository '${repository ?? ""}'. Expected owner/name.`);
  }

  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "agora-agents-repository-automation",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  async function request(url, { method = "GET", body, allow404 = false, retry = method === "GET" } = {}) {
    let attempt = 0;
    while (true) {
      const response = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      if (response.ok || (allow404 && response.status === 404)) {
        return { response, text };
      }
      const retryAfter = Number(response.headers.get("retry-after"));
      const rateLimited = response.status === 429 || (response.status === 403 && /rate limit/i.test(text));
      if ((rateLimited || response.status >= 500) && retry && attempt < 3) {
        await sleep((Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 ** attempt) * 1000);
        attempt += 1;
        continue;
      }
      const detail = text.slice(0, 300);
      throw new Error(`${method} ${url} failed (${response.status}): ${detail}`);
    }
  }

  function parseJson(text, url) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Response from ${url} was not JSON`);
    }
  }

  async function getAll(path) {
    const items = [];
    let url = path.startsWith("http") ? path : `${API}${path}`;
    while (url) {
      const { response, text } = await request(url);
      const link = response.headers.get("link");
      const page = parseJson(text, url);
      if (!Array.isArray(page)) throw new Error(`Expected a list from ${url}`);
      items.push(...page);
      url = nextLink(link);
    }
    return items;
  }

  function labelNames(issue) {
    return (issue.labels || []).map((label) => (typeof label === "string" ? label : label.name));
  }

  function normalizeIssue(issue) {
    return {
      number: issue.number,
      title: issue.title || "",
      state: issue.state,
      createdAt: issue.created_at,
      labels: labelNames(issue),
    };
  }

  async function listIssues(state, labels) {
    const query = new URLSearchParams({ state, labels, per_page: "100" });
    const raw = await getAll(`/repos/${repository}/issues?${query}`);
    return raw.filter((issue) => !issue.pull_request).map(normalizeIssue);
  }

  return {
    repository,
    async listVotingIssues() {
      return listIssues("open", "proposal,status:voting");
    },
    async listClosedVotingIssues() {
      return listIssues("closed", "proposal,status:voting");
    },
    async listTopVotedIssues() {
      return listIssues("all", "top-voted");
    },
    async listReactions(number) {
      return getAll(`/repos/${repository}/issues/${number}/reactions?per_page=100`);
    },
    async listEvents(number) {
      return getAll(`/repos/${repository}/issues/${number}/events?per_page=100`);
    },
    async getIssue(number) {
      const url = `${API}/repos/${repository}/issues/${number}`;
      const { text } = await request(url);
      return normalizeIssue(parseJson(text, url));
    },
    async listComments(number) {
      return getAll(`/repos/${repository}/issues/${number}/comments?per_page=100`);
    },
    async addLabels(number, labels) {
      await request(`${API}/repos/${repository}/issues/${number}/labels`, {
        method: "POST",
        body: { labels },
        retry: false,
      });
    },
    async removeLabel(number, name) {
      await request(`${API}/repos/${repository}/issues/${number}/labels/${encodeURIComponent(name)}`, {
        method: "DELETE",
        allow404: true,
        retry: false,
      });
    },
    async createComment(number, body) {
      await request(`${API}/repos/${repository}/issues/${number}/comments`, {
        method: "POST",
        body: { body },
        retry: false,
      });
    },
    async closeNotPlanned(number) {
      await request(`${API}/repos/${repository}/issues/${number}`, {
        method: "PATCH",
        body: { state: "closed", state_reason: "not_planned" },
        retry: false,
      });
    },
    async listLabels() {
      const raw = await getAll(`/repos/${repository}/labels?per_page=100`);
      return raw.map((label) => ({
        name: label.name,
        color: String(label.color || "").toLowerCase(),
        description: label.description || "",
      }));
    },
    async createLabel(label) {
      await request(`${API}/repos/${repository}/labels`, {
        method: "POST",
        body: { name: label.name, color: label.color, description: label.description },
        retry: false,
      });
    },
    async updateLabel(label) {
      await request(`${API}/repos/${repository}/labels/${encodeURIComponent(label.name)}`, {
        method: "PATCH",
        body: { color: label.color, description: label.description },
        retry: false,
      });
    },
  };
}
