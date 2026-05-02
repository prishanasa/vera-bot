/**
 * In-memory context store — handles idempotent versioned storage
 * for merchant, category, customer, and trigger contexts.
 */

class ContextStore {
  constructor() {
    // Map: scope -> context_id -> { version, payload, stored_at }
    this.store = {
      merchant: {},
      category: {},
      customer: {},
      trigger: {}
    };
    // Conversation history: conversation_id -> { merchant_id, turns[] }
    this.conversations = {};
  }

  /**
   * Store context. Returns true if stored, false if version not newer.
   */
  set(scope, context_id, version, payload) {
    if (!this.store[scope]) this.store[scope] = {};

    const existing = this.store[scope][context_id];
    if (existing && existing.version >= version) {
      return false; // no-op
    }

    this.store[scope][context_id] = {
      version,
      payload,
      stored_at: new Date().toISOString()
    };
    return true;
  }

  get(scope, context_id) {
    return this.store[scope]?.[context_id] || null;
  }

  getAllByScope(scope) {
    return this.store[scope] || {};
  }

  getCategoryByName(name) {
    // Try direct lookup
    const direct = this.store.category?.[name];
    if (direct) return direct.payload;

    // Try finding by category field
    for (const [id, data] of Object.entries(this.store.category || {})) {
      if (data.payload?.category === name || id.includes(name)) {
        return data.payload;
      }
    }
    return null;
  }

  getCustomersForMerchant(merchantId) {
    const customers = [];
    for (const [id, data] of Object.entries(this.store.customer || {})) {
      if (data.payload?.merchant_id === merchantId) {
        customers.push(data.payload);
      }
    }
    return customers;
  }

  getCounts() {
    return {
      category: Object.keys(this.store.category || {}).length,
      merchant: Object.keys(this.store.merchant || {}).length,
      customer: Object.keys(this.store.customer || {}).length,
      trigger: Object.keys(this.store.trigger || {}).length
    };
  }

  // ─── Conversation management ──────────────────────────────────────────────
  getConversation(conversationId) {
    return this.conversations[conversationId] || null;
  }

  initConversation(conversationId, merchantId) {
    if (!this.conversations[conversationId]) {
      this.conversations[conversationId] = {
        merchant_id: merchantId,
        turns: [],
        started_at: new Date().toISOString()
      };
    }
    return this.conversations[conversationId];
  }

  addConversationTurn(conversationId, turn) {
    if (!this.conversations[conversationId]) {
      this.conversations[conversationId] = { turns: [] };
    }
    this.conversations[conversationId].turns.push({
      ...turn,
      timestamp: new Date().toISOString()
    });
  }
}

export const contextStore = new ContextStore();
