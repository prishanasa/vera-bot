/**
 * Local self-test — validates all 5 required endpoints
 * Run: node test.js (with server running on port 3000)
 */

const BASE = process.env.BOT_URL || 'http://localhost:3000';

async function req(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE}${path}`, opts);
  const data = await res.json();
  return { status: res.status, data };
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  function check(name, condition, actual) {
    if (condition) {
      console.log(`  ✅ ${name}`);
      passed++;
    } else {
      console.log(`  ❌ ${name} — got: ${JSON.stringify(actual)}`);
      failed++;
    }
  }

  console.log('\n🧪 Vera Bot — Local Endpoint Test\n');
  console.log(`Target: ${BASE}\n`);

  // ─── GET /v1/healthz ──────────────────────────────────────────────────────
  console.log('1. GET /v1/healthz');
  try {
    const { status, data } = await req('GET', '/v1/healthz');
    check('status 200', status === 200, status);
    check('status = ok', data.status === 'ok', data.status);
    check('uptime_seconds present', typeof data.uptime_seconds === 'number', data.uptime_seconds);
    check('contexts_loaded present', typeof data.contexts_loaded === 'object', data.contexts_loaded);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── GET /v1/metadata ────────────────────────────────────────────────────
  console.log('\n2. GET /v1/metadata');
  try {
    const { status, data } = await req('GET', '/v1/metadata');
    check('status 200', status === 200, status);
    check('team_name present', !!data.team_name, data.team_name);
    check('model present', !!data.model, data.model);
    check('approach present', !!data.approach, data.approach);
    check('version present', !!data.version, data.version);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/context — category ─────────────────────────────────────────
  console.log('\n3. POST /v1/context (category scope)');
  try {
    const { status, data } = await req('POST', '/v1/context', {
      scope: 'category',
      context_id: 'dentists',
      version: 1,
      payload: {
        category: 'dentists',
        tone: 'clinical, reassuring, professional',
        offer_patterns: ['discounted check-up', 'recall reminder'],
        avoid: ['fear-mongering', 'jargon']
      },
      delivered_at: new Date().toISOString()
    });
    check('status 200', status === 200, status);
    check('accepted = true', data.accepted === true, data.accepted);
    check('ack_id present', !!data.ack_id, data.ack_id);
    check('stored_at present', !!data.stored_at, data.stored_at);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/context — idempotency check ────────────────────────────────
  console.log('\n3b. POST /v1/context (same version — no-op)');
  try {
    const { status, data } = await req('POST', '/v1/context', {
      scope: 'category',
      context_id: 'dentists',
      version: 1,
      payload: { category: 'dentists' },
      delivered_at: new Date().toISOString()
    });
    check('status 200', status === 200, status);
    check('accepted = false (no-op)', data.accepted === false, data.accepted);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/context — merchant ─────────────────────────────────────────
  console.log('\n4. POST /v1/context (merchant scope)');
  try {
    const { status, data } = await req('POST', '/v1/context', {
      scope: 'merchant',
      context_id: 'm_001_drmeera',
      version: 1,
      payload: {
        id: 'm_001_drmeera',
        category: 'dentists',
        identity: {
          name: "Dr. Meera's Dental Clinic",
          owner: 'Dr. Meera Sharma',
          location: 'South Delhi'
        },
        performance: {
          ctr_percent: 2.1,
          peer_median_ctr: 3.0,
          monthly_footfall: 120,
          avg_monthly_footfall: 140
        },
        offers: [
          { name: 'Dental Cleaning', price: 299, original_price: 599, valid_until: '2026-05-15' }
        ]
      },
      delivered_at: new Date().toISOString()
    });
    check('status 200', status === 200, status);
    check('accepted = true', data.accepted === true, data.accepted);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/tick ───────────────────────────────────────────────────────
  console.log('\n5. POST /v1/tick');
  try {
    const { status, data } = await req('POST', '/v1/tick', {
      now: new Date().toISOString(),
      available_triggers: ['trg_research_digest_dentists', 'trg_recall_m001']
    });
    check('status 200', status === 200, status);
    check('actions is array', Array.isArray(data.actions), data.actions);
    check('≤20 actions', (data.actions || []).length <= 20, data.actions?.length);
    if (data.actions?.length > 0) {
      const a = data.actions[0];
      check('action has merchant_id', !!a.merchant_id, a.merchant_id);
      check('action has body', !!a.body, a.body);
      check('action has suppression_key', !!a.suppression_key, a.suppression_key);
      console.log(`\n  📝 Sample message:\n  "${a.body}"\n`);
    }
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/reply ──────────────────────────────────────────────────────
  console.log('\n6. POST /v1/reply (accept)');
  try {
    const { status, data } = await req('POST', '/v1/reply', {
      conversation_id: 'conv_test_001',
      from_role: 'merchant',
      message: 'Yes, send it',
      turn_number: 2
    });
    check('status 200', status === 200, status);
    check('action is send/wait/end', ['send', 'wait', 'end'].includes(data.action), data.action);
    check('body or rationale present', !!(data.body || data.rationale), data);
    if (data.body) console.log(`  📝 Follow-up: "${data.body}"`);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/reply (rejection) ──────────────────────────────────────────
  console.log('\n6b. POST /v1/reply (rejection)');
  try {
    const { status, data } = await req('POST', '/v1/reply', {
      conversation_id: 'conv_test_002',
      from_role: 'merchant',
      message: 'No, not now',
      turn_number: 1
    });
    check('status 200', status === 200, status);
    check('action present', !!data.action, data.action);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── POST /v1/reply (end) ─────────────────────────────────────────────────
  console.log('\n6c. POST /v1/reply (end of conversation)');
  try {
    const { status, data } = await req('POST', '/v1/reply', {
      conversation_id: 'conv_test_003',
      from_role: 'merchant',
      message: 'Thanks, got it',
      turn_number: 5
    });
    check('status 200', status === 200, status);
    check('action = end', data.action === 'end', data.action);
  } catch (e) { console.log(`  ❌ Request failed: ${e.message}`); failed++; }

  // ─── Summary ─────────────────────────────────────────────────────────────
  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (failed === 0) {
    console.log('🎉 All tests passed! Bot is ready for submission.\n');
  } else {
    console.log('⚠️  Fix failing tests before submission.\n');
  }

  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(e => {
  console.error('Test runner error:', e);
  process.exit(1);
});
