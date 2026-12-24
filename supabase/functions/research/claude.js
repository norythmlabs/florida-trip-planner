/*
 * claude.js: one way to ask Claude Sonnet a question and get checked JSON back.
 */
export const MODEL = 'claude-sonnet-5-6';
/** A paused search turn is resumed at most this often, so that a run can never loop forever. */
const MAX_RESUMES = 4;

/**
 * @param {object} client The Anthropic SDK client, or a stand-in for tests.
 * @returns {{ ask: Function }}
 */
export function createClaude(client) {
  /** One full answer, including resumed turns. Adds what it cost to `usage`. */
  async function once({ system, prompt, schema, searches, maxTokens, effort }, usage) {
    const messages = [{ role: 'user', content: prompt }];
    const urls = [];
    for (let turn = 0; turn <= MAX_RESUMES; turn++) {
      // Streaming, because a long search would otherwise look like a dead connection.
      const response = await client.beta.messages.stream({
        model: MODEL,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system, messages,
        output_config: { effort, format: { type: 'json_schema', schema } },
        // "direct": search results come back in the answer, so that the links can be checked.
        ...(searches ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: searches, allowed_callers: ['direct'] }] } : {}),
      }).finalMessage();
      const u = response.usage ?? {};
      usage.input += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      usage.output += u.output_tokens ?? 0;
      usage.searches += u.server_tool_use?.web_search_requests ?? 0;
      for (const b of response.content) {
        // A failed search has an object here instead of a list.
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) urls.push(...b.content.map(r => r.url));
      }
      if (response.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: response.content }); continue; }
      if (response.stop_reason !== 'end_turn') throw new Error(`Claude stopped early: ${response.stop_reason}`);
      // With web search, the JSON is in the last text block. Earlier ones are thinking out loud.
      const data = JSON.parse(response.content.filter(b => b.type === 'text').at(-1)?.text ?? '');
      return { data, urls };
    }
    throw new Error('Claude did not finish searching.');
  }

  return {
    /**
     * Ask, and retry once if the answer is unusable. `check` may throw to refuse an answer.
     * API errors are not retried here: the SDK already did that when it could help.
     *
     * @returns {Promise<{ result: any, urls: string[] }>} `result` is what `check` returned.
     */
    async ask(question, usage, check = data => data) {
      let last;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const { data, urls } = await once(question, usage);
          return { result: check(data), urls };
        } catch (error) {
          if (error.status) throw Object.assign(error, { claude: true });
          last = error;
        }
      }
      throw Object.assign(last, { claude: true });
    },
  };
}
