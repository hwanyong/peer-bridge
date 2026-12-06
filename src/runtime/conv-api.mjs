export class ConversationApi {
  constructor({ lsAddress, csrfToken, projectId } = {}) {
    this.lsAddress = lsAddress || process.env.ANTIGRAVITY_LS_ADDRESS || null;
    this.csrfToken = csrfToken || process.env.ANTIGRAVITY_CSRF_TOKEN || null;
    this.projectId = projectId || process.env.ANTIGRAVITY_PROJECT_ID || 'default-cli-project';
  }

  isConfigured() {
    return Boolean(this.lsAddress && this.csrfToken);
  }

  async call(method, body) {
    if (!this.isConfigured()) {
      throw new Error('Missing Antigravity LS credentials (lsAddress / csrfToken)');
    }
    const url = `http://${this.lsAddress}/product.v1.ConversationService/${method}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': this.csrfToken,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`ConversationService/${method} HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return json;
  }

  async createConversation({ title, model = 'flash', tags = ['peer-bridge'], prompt, projectId } = {}) {
    const payload = {
      projectId: projectId || this.projectId,
      title,
      model,
      tags,
    };
    if (prompt) payload.prompt = prompt;
    return this.call('CreateConversation', payload);
  }

  async getConversation(conversationId) {
    return this.call('GetConversation', { conversationId });
  }

  async listConversations(opts = {}) {
    return this.call('ListConversations', opts);
  }

  async updateConversation(conversationId, annotations) {
    return this.call('UpdateConversation', { conversationId, annotations });
  }

  static isPeerBridgeOwned(payload) {
    const c = payload?.conversation || payload || {};
    const metaTags = Array.isArray(c.metadata?.tags) ? c.metadata.tags : [];
    const annTags = Array.isArray(c.annotations?.tags) ? c.annotations.tags : [];
    const title = String(c.annotations?.title || c.title || '');
    return (
      metaTags.includes('peer-bridge') ||
      metaTags.includes('peer-bridge-poc') ||
      annTags.includes('peer-bridge') ||
      annTags.includes('peer-bridge-poc') ||
      title.startsWith('peer-bridge:')
    );
  }

  async deleteConversation(conversationId, { force = false } = {}) {
    if (!conversationId) {
      throw new Error('INVALID_CONVERSATION_ID: conversationId is required');
    }
    const protectedIds = new Set(
      [
        process.env.ANTIGRAVITY_CONVERSATION_ID,
        process.env.PBRIDGE_PROTECTED_CONVERSATION_ID,
      ].filter(Boolean),
    );
    if (protectedIds.has(conversationId)) {
      throw new Error(
        `SELF_DELETE_BLOCKED: Refusing to delete active/protected conversation ${conversationId}`,
      );
    }
    if (!force) {
      const existing = await this.getConversation(conversationId);
      if (!ConversationApi.isPeerBridgeOwned(existing)) {
        throw new Error(
          `OWNERSHIP_MISMATCH: Refusing to delete conversation ${conversationId} without peer-bridge metadata tags (pass force=true to override)`,
        );
      }
    }
    return this.call('DeleteConversation', { conversationId });
  }
}
