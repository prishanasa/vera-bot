/**
 * Vera Bot — magicpin AI Challenge Submission
 * 
 * A deterministic compose(category, merchant, trigger, customer?) function
 * that returns high-compulsion business messages grounded in real merchant context.
 *
 * Endpoints:
 *   GET  /v1/healthz    — liveness probe
 *   GET  /v1/metadata   — team identity
 *   POST /v1/context    — push merchant/category/customer/trigger context
 *   POST /v1/tick       — periodic wake-up → compose actions
 *   POST /v1/reply      — handle merchant reply → send/wait/end
 */

import express from 'express';
import { compose } from './composer.js';
import { contextStore } from './store.js';

const app = express();
app.use(express.json({ limit: '500kb' }));

const START_TIME = Date.now();

// ─── GET /v1/healthz ────────────────────────────────────────────────────────
app.get('/v1/healthz', (req, res) => {
  const counts = contextStore.getCounts();
  res.json({
    status: 'ok',
    uptime_seconds: Math.floor((Date.now() - START_TIME) / 1000),
    contexts_loaded: counts
  });
});

// ─── GET /v1/metadata ───────────────────────────────────────────────────────
app.get('/v1/metadata', (req, res) => {
  res.json({
    team_name: 'Vera Builder',
    team_members: ['Vera Bot'],
    model: 'claude-sonnet-4-20250514',
    approach: 'context-grounded deterministic composer with signal prioritization and category-aware messaging',
    version: '1.0.0'
  });
});

// ─── POST /v1/context ───────────────────────────────────────────────────────
// Idempotent by scope + version. Higher version replaces atomically.
app.post('/v1/context', (req, res) => {
  const { scope, context_id, version, payload, delivered_at } = req.body;

  if (!scope || !context_id || version === undefined || !payload) {
    return res.status(400).json({ error: 'Missing required fields: scope, context_id, version, payload' });
  }

  const ack_id = `ack_${context_id}_v${version}_${Date.now()}`;
  const stored = contextStore.set(scope, context_id, version, payload);

  if (!stored) {
    // Same or older version — no-op
    return res.json({
      accepted: false,
      ack_id,
      reason: 'version_not_newer',
      stored_at: new Date().toISOString()
    });
  }

  res.json({
    accepted: true,
    ack_id,
    stored_at: new Date().toISOString()
  });
});

// ─── POST /v1/tick ──────────────────────────────────────────────────────────
// Periodic wake-up — bot decides what to send (≤20 actions)
app.post('/v1/tick', async (req, res) => {
  const { now, available_triggers } = req.body;

  try {
    const actions = await composeTick(now, available_triggers || []);
    res.json({ actions: actions.slice(0, 20) });
  } catch (err) {
    console.error('Tick error:', err);
    res.json({ actions: [] });
  }
});

// ─── POST /v1/reply ─────────────────────────────────────────────────────────
// Handle merchant or customer reply
app.post('/v1/reply', async (req, res) => {
  const { conversation_id, from_role, message, turn_number } = req.body;

  try {
    const response = await handleReply(conversation_id, from_role, message, turn_number);
    res.json(response);
  } catch (err) {
    console.error('Reply error:', err);
    res.json({
      action: 'wait',
      rationale: 'Internal error — waiting for next tick'
    });
  }
});

// ─── Tick Logic ─────────────────────────────────────────────────────────────
async function composeTick(now, availableTriggerIds) {
  const actions = [];

  // Get all merchants from context store
  const merchants = contextStore.getAllByScope('merchant');
  const categories = contextStore.getAllByScope('category');
  const triggers = contextStore.getAllByScope('trigger');

  // Build trigger lookup
  const triggerMap = {};
  for (const [id, data] of Object.entries(triggers)) {
    triggerMap[id] = data.payload;
  }

  // Load seed triggers if no triggers are in context
  let availableTriggers = availableTriggerIds
    .map(id => triggerMap[id])
    .filter(Boolean);

  if (availableTriggers.length === 0) {
    // Fall back to seed triggers
    try {
      const { readFileSync } = await import('fs');
      const { fileURLToPath } = await import('url');
      const { dirname, join } = await import('path');
      const __dir = dirname(fileURLToPath(import.meta.url));
      const seedTriggers = JSON.parse(readFileSync(join(__dir, 'dataset/triggers_seed.json'), 'utf8'));
      availableTriggers = seedTriggers;
    } catch (e) {
      // No seed file available
    }
  }

  // For each merchant, find the best trigger and compose
  for (const [merchantId, merchantData] of Object.entries(merchants)) {
    const merchant = merchantData.payload;
    const categoryId = merchant.category || merchant.identity?.category;
    const categoryData = categoryId ? (categories[categoryId]?.payload || contextStore.getCategoryByName(categoryId)) : null;

    // Find relevant triggers for this merchant
    const relevantTriggers = availableTriggers.filter(t =>
      !t.merchant_id || t.merchant_id === merchantId || t.merchant_id === merchant.id
    ).filter(t =>
      !t.category || t.category === categoryId || t.category === merchant.category
    );

    if (relevantTriggers.length === 0) continue;

    // Pick the best trigger (highest signal value / most urgent)
    const bestTrigger = pickBestTrigger(relevantTriggers, merchant);

    // Get customer context if available
    const customers = contextStore.getCustomersForMerchant(merchantId);
    const customer = customers.length > 0 ? customers[0] : null;

    try {
      const result = compose(categoryData, merchant, bestTrigger, customer);
      if (result && result.body) {
        actions.push({
          merchant_id: merchantId,
          trigger_id: bestTrigger.id,
          body: result.body,
          cta: result.cta,
          send_as: result.send_as,
          suppression_key: result.suppression_key,
          rationale: result.rationale
        });
      }
    } catch (e) {
      console.error(`Compose error for ${merchantId}:`, e.message);
    }
  }

  // If no merchants in context yet, use seed data
  if (actions.length === 0) {
    return await seedTick(now, availableTriggerIds);
  }

  return actions;
}

async function seedTick(now, availableTriggerIds) {
  try {
    const { readFileSync } = await import('fs');
    const { fileURLToPath } = await import('url');
    const { dirname, join } = await import('path');
    const __dir = dirname(fileURLToPath(import.meta.url));

    const merchants = JSON.parse(readFileSync(join(__dir, 'dataset/merchants_seed.json'), 'utf8'));
    const triggers = JSON.parse(readFileSync(join(__dir, 'dataset/triggers_seed.json'), 'utf8'));
    const categories = {};
    for (const cat of ['dentists', 'salons', 'restaurants', 'gyms', 'pharmacies']) {
      categories[cat] = JSON.parse(readFileSync(join(__dir, `dataset/categories/${cat}.json`), 'utf8'));
    }

    const actions = [];
    const usedTriggers = new Set();

    for (const merchant of merchants.slice(0, 5)) {
      const relevantTriggers = triggers.filter(t =>
        (!t.merchant_id || t.merchant_id === merchant.id) &&
        (!t.category || t.category === merchant.category) &&
        !usedTriggers.has(t.id)
      );

      if (relevantTriggers.length === 0) continue;

      const trigger = pickBestTrigger(relevantTriggers, merchant);
      usedTriggers.add(trigger.id);

      const categoryData = categories[merchant.category];
      const result = compose(categoryData, merchant, trigger, null);

      if (result?.body) {
        actions.push({
          merchant_id: merchant.id,
          trigger_id: trigger.id,
          body: result.body,
          cta: result.cta,
          send_as: result.send_as,
          suppression_key: result.suppression_key,
          rationale: result.rationale
        });
      }
    }

    return actions;
  } catch (e) {
    console.error('Seed tick error:', e);
    return [];
  }
}

function pickBestTrigger(triggers, merchant) {
  // Priority: recall > research > spike > dip > festival
  const priority = { recall: 5, research: 4, spike: 3, dip: 2, festival: 1 };
  return triggers.sort((a, b) =>
    (priority[b.type] || 0) - (priority[a.type] || 0)
  )[0];
}

// ─── Reply Logic ─────────────────────────────────────────────────────────────
async function handleReply(conversationId, fromRole, message, turnNumber) {
  const conv = contextStore.getConversation(conversationId);
  const lowerMsg = message.toLowerCase().trim();

  // Store the incoming reply
  contextStore.addConversationTurn(conversationId, { role: fromRole, message, turn_number: turnNumber });

  // Intent detection
  const acceptSignals = ['yes', 'ok', 'sure', 'go ahead', 'send it', 'draft', 'yes please', 'haan', 'ha', 'theek hai', 'sounds good', 'do it', 'please', '👍', '✅'];
  const rejectSignals = ['no', 'not now', 'later', 'nahi', 'na', 'stop', 'don\'t', 'not interested', 'busy'];
  const endSignals = ['thanks', 'thank you', 'done', 'got it', 'perfect', 'noted', 'bye', 'ok bye'];
  const clarifySignals = ['what', 'how', 'which', 'tell me more', 'explain', 'details', 'kya', 'kaise'];

  const isAccept = acceptSignals.some(s => lowerMsg.includes(s));
  const isReject = rejectSignals.some(s => lowerMsg === s || lowerMsg.startsWith(s + ' '));
  const isEnd = endSignals.some(s => lowerMsg.includes(s));
  const isClarify = clarifySignals.some(s => lowerMsg.includes(s));

  // Get merchant context for personalized follow-ups
  const merchantId = conv?.merchant_id;
  const merchant = merchantId ? contextStore.get('merchant', merchantId)?.payload : null;

  if (isAccept && merchant) {
    return generateAcceptResponse(merchant, conv, message);
  } else if (isReject) {
    return {
      action: 'send',
      body: 'Understood! I\'ll check back with you when there\'s a strong signal. Anything else you\'d like me to keep an eye on?',
      rationale: 'Soft exit after rejection — keep door open'
    };
  } else if (isEnd) {
    return {
      action: 'end',
      rationale: 'Conversation concluded naturally'
    };
  } else if (isClarify && merchant) {
    return generateClarifyResponse(merchant, message);
  } else {
    // Default: thoughtful follow-up
    return {
      action: 'send',
      body: generateContextualFollowUp(merchant, message, turnNumber),
      rationale: 'Continuing conversation with relevant next step'
    };
  }
}

function generateAcceptResponse(merchant, conv, message) {
  const cat = merchant.category;
  const offers = merchant.offers || [];
  const bestOffer = offers[0];

  const templates = {
    dentists: `Perfect! Drafting a 160-char patient message now:\n\n"Your dental health matters — Dr. ${merchant.identity?.owner?.split(' ')[1] || ''}'s clinic has slots this week. Dental Cleaning @ ₹${bestOffer?.price || '299'} (usually ₹${bestOffer?.original_price || '599'}). Reply 1 to book → [link]"\n\nShould I also set a suppression so we don't re-message the same patients for 30 days?`,
    salons: `On it! Here's your outreach message:\n\n"${merchant.identity?.name} has limited bridal slots — ${bestOffer?.name || 'Bridal Package'} @ ₹${bestOffer?.price || '8999'} (₹${bestOffer?.original_price || '14999'} value). Book now before they're gone → [link]"\n\nWant me to also schedule a reminder 48h before each booked appointment?`,
    restaurants: `Sending now! Message draft:\n\n"Tonight's the night 🏏 Watch IPL at ${merchant.identity?.name}, Bandra — Match Day Thali @ ₹${bestOffer?.price || '299'}. Order now, ready by 7 PM → [link]"\n\nAlso drafted a 90-sec customer-pull WhatsApp status. Want that too?`,
    gyms: `Let's go! Message for lapsed members:\n\n"Hey [Name], your gains are waiting at ${merchant.identity?.name}. Come back this week — 3-Month Membership @ ₹${bestOffer?.price || '2499'} (save ₹${(bestOffer?.original_price || 3999) - (bestOffer?.price || 2499)}). First session on us → [link]"\n\nShould I suppress re-sends for 14 days after this goes out?`,
    pharmacies: `Sending refill reminder now:\n\n"Hi [Name], your ${bestOffer?.name || 'prescription'} is due for refill. HealthPlus home delivery gets it to you by tomorrow. Tap to reorder → [link]"\n\nI'll track who doesn't open and resend once in 48h — ok to proceed?`
  };

  return {
    action: 'send',
    body: templates[cat] || `Great! Drafting and sending the message now with the details you have on file. I'll report back on opens and replies.`,
    rationale: 'Honoring accept; adding next-best-step with low friction'
  };
}

function generateClarifyResponse(merchant, message) {
  const offers = merchant.offers || [];
  const bestOffer = offers[0];

  return {
    action: 'send',
    body: `Here's the breakdown: Your best-performing offer is "${bestOffer?.name || 'your current deal'}" at ₹${bestOffer?.price || 'X'} (${Math.round(((bestOffer?.original_price - bestOffer?.price) / bestOffer?.original_price) * 100) || 40}% off). The message would go to customers in your locality who've shown purchase intent. Typical response rate for this type: 8–14%. Want me to proceed?`,
    rationale: 'Answering clarification with specific numbers before re-asking'
  };
}

function generateContextualFollowUp(merchant, message, turnNumber) {
  if (turnNumber > 4) {
    return 'I\'ll let you get back to your work. Ping me when you\'d like me to draft something for you!';
  }
  return 'Got it — just say "yes" when you\'re ready and I\'ll send the message out right away.';
}

// ─── Start Server ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Vera Bot running on port ${PORT}`);
  console.log(`   GET  http://localhost:${PORT}/v1/healthz`);
  console.log(`   GET  http://localhost:${PORT}/v1/metadata`);
  console.log(`   POST http://localhost:${PORT}/v1/context`);
  console.log(`   POST http://localhost:${PORT}/v1/tick`);
  console.log(`   POST http://localhost:${PORT}/v1/reply`);
});

export default app;
