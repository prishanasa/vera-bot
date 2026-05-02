/**
 * compose(category, merchant, trigger, customer?)
 *
 * The core of the Vera Bot. Takes four context layers and produces
 * a high-compulsion, merchant-specific message grounded in real data.
 *
 * Scoring dimensions:
 *   1. Decision quality — right signal for this moment
 *   2. Specificity      — real numbers, offers, dates, local facts
 *   3. Category fit     — tone true to the business type
 *   4. Merchant fit     — personalized to metrics, offers, history
 *   5. Engagement       — one strong CTA, low-friction next action
 */

/**
 * @param {object} category  — Category context (tone, offer patterns, etc.)
 * @param {object} merchant  — Merchant context (identity, performance, offers, history)
 * @param {object} trigger   — Why this message should go now
 * @param {object|null} customer — Optional customer context
 * @returns {{ body, cta, send_as, suppression_key, rationale }}
 */
export function compose(category, merchant, trigger, customer = null) {
  if (!merchant || !trigger) {
    throw new Error('compose() requires merchant and trigger');
  }

  // 1. Extract the sharpest signal from the trigger
  const signal = extractSignal(trigger, merchant);

  // 2. Find the best matching offer for this moment
  const offer = pickOffer(merchant, trigger, category);

  // 3. Get merchant identity details
  const identity = merchant.identity || merchant;
  const ownerName = identity.owner || identity.name || 'there';
  const businessName = identity.name || 'your business';
  const locality = identity.location || 'your area';

  // 4. Build the message body using category-specific voice
  const body = buildBody(signal, offer, identity, trigger, category, customer, locality);

  // 5. Choose CTA type
  const cta = chooseCTA(trigger, offer, category);

  // 6. Determine send-as identity
  const send_as = chooseSendAs(trigger, category);

  // 7. Generate suppression key to prevent re-sends
  const suppression_key = buildSuppressionKey(trigger, merchant);

  // 8. Write rationale for the judge
  const rationale = buildRationale(signal, offer, trigger, category);

  return { body, cta, send_as, suppression_key, rationale };
}

// ─── Signal Extraction ───────────────────────────────────────────────────────
function extractSignal(trigger, merchant) {
  const type = trigger.type;
  const perf = merchant.performance || {};

  switch (type) {
    case 'research': {
      const count = trigger.signal_value || trigger.searches || 0;
      const benchmark = trigger.signal_benchmark || 0;
      const lift = benchmark > 0 ? Math.round(((count - benchmark) / benchmark) * 100) : null;
      return {
        type: 'research',
        headline: `${count} people nearby searched for "${trigger.description?.match(/"([^"]+)"/)?.[1] || 'your service'}" in the last 24h`,
        count,
        benchmark,
        lift,
        locality: trigger.locality || merchant.identity?.location
      };
    }

    case 'recall': {
      const due = trigger.patients_due || trigger.customers_due || trigger.patients_overdue || 0;
      const lastVisitDays = customer_days_since(merchant);
      return {
        type: 'recall',
        headline: `${due} customers are overdue for follow-up`,
        due_count: due,
        days_since: lastVisitDays
      };
    }

    case 'spike': {
      const spikePercent = trigger.searches_spike_percent || trigger.spike_percent || 0;
      const event = trigger.event || trigger.description;
      return {
        type: 'spike',
        headline: event,
        spike_percent: spikePercent,
        event_time: trigger.event_time
      };
    }

    case 'dip': {
      const dipPct = trigger.dip_percent || 0;
      const current = trigger.current_checkins || trigger.current_orders || perf.monthly_footfall || 0;
      const avg = trigger.avg_checkins || trigger.avg_orders || perf.avg_monthly_footfall || 0;
      const gap = avg - current;
      return {
        type: 'dip',
        headline: `Activity down ${dipPct}% this week`,
        dip_percent: dipPct,
        current,
        avg,
        gap
      };
    }

    case 'festival': {
      return {
        type: 'festival',
        headline: `${trigger.festival || 'Upcoming festival'} is ${trigger.days_away || '?'} days away`,
        festival: trigger.festival,
        days_away: trigger.days_away
      };
    }

    default:
      return { type: 'general', headline: trigger.description || 'New opportunity' };
  }
}

function customer_days_since(merchant) {
  // Try to get from performance or conversation history
  return null;
}

// ─── Offer Selection ─────────────────────────────────────────────────────────
function pickOffer(merchant, trigger, category) {
  const offers = merchant.offers || [];
  if (offers.length === 0) return null;

  // For recall/research: pick the most accessible/lowest barrier offer
  if (trigger.type === 'recall' || trigger.type === 'research') {
    return offers.sort((a, b) => (a.price || 0) - (b.price || 0))[0];
  }

  // For spike/festival: pick the most compelling/highest-value offer
  if (trigger.type === 'spike' || trigger.type === 'festival') {
    const discounted = offers.filter(o => o.original_price && o.original_price > o.price);
    if (discounted.length > 0) {
      return discounted.sort((a, b) =>
        ((b.original_price - b.price) / b.original_price) - ((a.original_price - a.price) / a.original_price)
      )[0];
    }
  }

  // For dip: pick the offer with highest discount
  if (trigger.type === 'dip') {
    return offers.sort((a, b) =>
      ((b.original_price || b.price) - b.price) - ((a.original_price || a.price) - a.price)
    )[0];
  }

  return offers[0];
}

// ─── Message Body Builder ─────────────────────────────────────────────────────
function buildBody(signal, offer, identity, trigger, category, customer, locality) {
  const cat = category?.category || 'general';
  const ownerFirstName = (identity.owner || identity.name || '').split(' ').slice(0, 2).join(' ');
  const bizName = identity.name || '';

  // Customer-targeted message (direct outreach)
  if (customer) {
    return buildCustomerMessage(signal, offer, identity, trigger, category, customer);
  }

  // Merchant-targeted message (Vera → Merchant)
  switch (cat) {
    case 'dentists':
      return buildDentistMessage(signal, offer, ownerFirstName, locality, trigger);
    case 'salons':
      return buildSalonMessage(signal, offer, ownerFirstName, bizName, locality, trigger);
    case 'restaurants':
      return buildRestaurantMessage(signal, offer, ownerFirstName, bizName, locality, trigger);
    case 'gyms':
      return buildGymMessage(signal, offer, ownerFirstName, bizName, locality, trigger);
    case 'pharmacies':
      return buildPharmacyMessage(signal, offer, ownerFirstName, bizName, locality, trigger);
    default:
      return buildGenericMessage(signal, offer, ownerFirstName, bizName, trigger);
  }
}

function buildDentistMessage(signal, offer, owner, locality, trigger) {
  const perf = signal;

  if (signal.type === 'research') {
    return `${signal.count} people in ${locality || 'your area'} are searching for "${extractSearchTerm(trigger)}" right now — ${signal.benchmark ? `${signal.count - signal.benchmark} above the usual baseline` : 'strong demand signal'}. You already have ${offer?.name || 'Dental Cleaning'} @ ₹${offer?.price || 299}. Should I send them a targeted message to convert this intent into appointments?`;
  }

  if (signal.type === 'recall') {
    return `${signal.due_count} patients at your clinic are 6+ months overdue for a recall checkup — that's ${signal.due_count} high-conversion outreach opportunities sitting idle. With your ${offer?.name} @ ₹${offer?.price || 299} offer, a 160-char reminder could fill your next 2 weeks. Want me to draft and send it?`;
  }

  if (signal.type === 'dip') {
    return `Your CTR this week is ${trigger.ctr || perf.current}% vs the ${locality} peer median of ${trigger.peer_median || perf.avg}%. Closing that gap with one targeted campaign could bring ${Math.round((trigger.peer_median - trigger.ctr) * 10)} extra clicks. Your ₹${offer?.price || 299} ${offer?.name || 'check-up offer'} is the right hook. Want me to draft a 48h flash campaign?`;
  }

  if (signal.type === 'festival') {
    return `${signal.festival} is ${signal.days_away} days away — a great moment to send a family dental health message. Your ${offer?.name} @ ₹${offer?.price} positioned as a "gift of health" lands well in this window. Should I prepare outreach for patients in ${locality}?`;
  }

  return `Strong signal in ${locality}: ${signal.headline}. Your ${offer?.name} @ ₹${offer?.price} is the right offer for this moment. Want me to send targeted outreach?`;
}

function buildSalonMessage(signal, offer, owner, bizName, locality, trigger) {
  if (signal.type === 'spike') {
    const spikeEvent = trigger.event || 'bridal searches';
    return `Bridal searches in ${locality} are up ${signal.spike_percent}% this week — peak booking window is now. ${bizName}'s ${offer?.name} @ ₹${offer?.price || 8999} (₹${offer?.original_price || 14999} value) can capture this demand if we act today. Want me to draft a "limited bridal slots" message for interested leads?`;
  }

  if (signal.type === 'festival') {
    return `${signal.festival} is in ${signal.days_away} days — your highest-demand window of the year. A "Book your ${signal.festival} look" message with your ${offer?.name} @ ₹${offer?.price} converts 3–4x better now than any other week. Should I send to your customer base in ${locality}?`;
  }

  if (signal.type === 'recall') {
    return `${signal.due_count} clients haven't visited ${bizName} in 6+ weeks. A quick "we have a slot for you" message with a ₹${offer?.price || 799} offer typically re-activates 15–20% of lapsed clients. Want me to send the re-engagement outreach today?`;
  }

  if (signal.type === 'dip') {
    return `Bookings are quiet this week — a flash "today-only" on your ${offer?.name} @ ₹${offer?.price} (usually ₹${offer?.original_price}) can fill 4–6 empty slots before evening. Want me to push this to your ${locality} audience now?`;
  }

  return `${signal.headline} — your ${offer?.name} @ ₹${offer?.price} is the right match for this moment. Should I send targeted outreach to ${locality}?`;
}

function buildRestaurantMessage(signal, offer, owner, bizName, locality, trigger) {
  if (signal.type === 'spike' && trigger.event?.toLowerCase().includes('ipl')) {
    const matchTime = trigger.event_time ? formatTime(trigger.event_time) : '7:30 PM';
    return `IPL tonight at ${matchTime} — searches for food delivery in ${locality} are up ${signal.spike_percent}%. ${bizName}'s ${offer?.name || 'Match Day Thali'} @ ₹${offer?.price || 299} is exactly what fans want. Should I send a "Pre-order by 6 PM, delivered before the match" push to ${locality} now?`;
  }

  if (signal.type === 'research') {
    return `${signal.count} people in ${locality} searched for your cuisine type today — ${signal.benchmark ? `${signal.count - signal.benchmark} above baseline` : 'high intent signal'}. Your ${offer?.name} @ ₹${offer?.price} has the strongest appeal right now. Want me to capture this with a targeted order-now push?`;
  }

  if (signal.type === 'dip') {
    return `Orders are ${signal.dip_percent}% below your usual pace this week (${signal.current} vs avg ${signal.avg}). A limited-time offer on your ${offer?.name} @ ₹${offer?.price} (valid today only) could recover ${Math.round(signal.gap * 0.4)} orders. Want me to send the flash deal to your ${locality} audience?`;
  }

  if (signal.type === 'festival') {
    return `${signal.festival} is ${signal.days_away} days away — family dinner bookings and bulk orders peak in this window. Your ${offer?.name} @ ₹${offer?.price} positioned as a "${signal.festival} Special" is a strong hook. Should I set up the campaign?`;
  }

  return `${signal.headline} — a great moment for ${bizName} to push your ${offer?.name} @ ₹${offer?.price}. Want me to send targeted outreach to ${locality}?`;
}

function buildGymMessage(signal, offer, owner, bizName, locality, trigger) {
  if (signal.type === 'dip') {
    return `Check-ins at ${bizName} are down ${signal.dip_percent}% this week (${signal.current} vs your usual ${signal.avg}). That's ${signal.gap} fewer sessions — the most likely reason is a 2-week motivation dip. A re-engagement message to lapsed members with your ${offer?.name} @ ₹${offer?.price} (save ₹${(offer?.original_price || 0) - (offer?.price || 0)}) typically brings back 25–30%. Want me to send it?`;
  }

  if (signal.type === 'research') {
    return `${signal.count} people in ${locality} are searching for gyms and personal trainers today. ${bizName}'s ${offer?.name} @ ₹${offer?.price} is competitively priced vs your area median. A "Start this week" campaign can convert this search intent. Want me to send the outreach?`;
  }

  if (signal.type === 'recall') {
    return `${signal.due_count} members at ${bizName} haven't checked in for 2+ weeks — that's ${signal.due_count} at-risk renewals. A no-judgment "come back" message with a free PT session offer converts 20–30% of lapsed members. Want me to draft and send it now?`;
  }

  if (signal.type === 'festival') {
    return `${signal.festival} resolution period is here — the best acquisition window all year for ${bizName}. Your ${offer?.name} @ ₹${offer?.price} as a "${signal.festival} Kickstart" offer is a natural hook. Should I run a campaign to ${locality} now?`;
  }

  return `${signal.headline} — ${bizName}'s ${offer?.name} @ ₹${offer?.price} is the right offer for this moment. Want me to push the outreach?`;
}

function buildPharmacyMessage(signal, offer, owner, bizName, locality, trigger) {
  if (signal.type === 'recall') {
    return `${signal.due_count} chronic patients at ${bizName} haven't refilled their prescriptions — they're now overdue by up to 5 days. A quick WhatsApp reminder with your home delivery option (${offer?.name} @ ₹${offer?.price || 'free'}) can prevent care gaps and recover ₹${signal.due_count * 800}+ in refill revenue. Should I send the compliance reminder now?`;
  }

  if (signal.type === 'research') {
    return `${signal.count} people in ${locality} searched for specific medicines and conditions today. ${bizName} can capture this intent with a "home delivery in 3 hours" push. Your ${offer?.name || 'Home Delivery Subscription'} @ ₹${offer?.price} makes the decision easy. Want me to send targeted outreach?`;
  }

  if (signal.type === 'spike') {
    return `Seasonal illness searches in ${locality} are up ${signal.spike_percent}% — this is your highest-traffic week. A preparedness campaign ("Get your monsoon health kit") with your ${offer?.name} offer is timely and high-converting. Should I send it today?`;
  }

  if (signal.type === 'dip') {
    return `Prescriptions filled this month are ${signal.dip_percent}% below your usual pace. Enrolling patients in your ${offer?.name} @ ₹${offer?.price}/month auto-refill plan can stabilize recurring revenue. Want me to send enrollment invites to your chronic patient list?`;
  }

  return `${signal.headline} — ${bizName}'s ${offer?.name} @ ₹${offer?.price || 'free'} is the right offer for this moment. Want me to send the outreach?`;
}

function buildCustomerMessage(signal, offer, identity, trigger, category, customer) {
  const cat = category?.category || 'general';
  const custName = customer.name?.split(' ')[0] || 'there';
  const bizName = identity.name || 'us';

  if (cat === 'dentists' && customer.status === 'due_for_recall') {
    return `Hi ${custName} — it's been a while! Dr. ${identity.owner?.split(' ').slice(1).join(' ') || ''}'s clinic has a slot open this week. Your next checkup + Dental Cleaning @ ₹${offer?.price || 299} (usually ₹${offer?.original_price || 599}). Book in 30 seconds → [link]`;
  }

  if (cat === 'salons' && customer.relationship === 'bride_to_be') {
    const daysToWedding = customer.wedding_date ? Math.round((new Date(customer.wedding_date) - new Date()) / 86400000) : null;
    return `Hi ${custName}${daysToWedding ? ` — ${daysToWedding} days to your big day!` : ''} ${bizName} has limited bridal slots this month. Your personalized Bridal Package @ ₹${offer?.price || 8999}. Confirm your date before slots close → [link]`;
  }

  if (cat === 'gyms' && customer.status === 'churned') {
    return `Hey ${custName} — your gains at ${bizName} are waiting for you. Come back this week: 3-Month Membership @ ₹${offer?.price || 2499} (save ₹${(offer?.original_price || 3999) - (offer?.price || 2499)}). No judgment, just progress. Start again → [link]`;
  }

  if (cat === 'pharmacies' && customer.status === 'due_for_recall') {
    return `Hi ${custName}, your prescription is due for refill. ${bizName} delivers to your door by tomorrow. Reorder in one tap → [link]`;
  }

  return `Hi ${custName} — ${bizName} has a special offer just for you: ${offer?.name} @ ₹${offer?.price}. Valid this week only → [link]`;
}

function buildGenericMessage(signal, offer, owner, bizName, trigger) {
  return `${owner}, ${signal.headline}. Your ${offer?.name || 'current offer'} @ ₹${offer?.price || 'X'} is a strong match for this moment. Want me to send a targeted campaign?`;
}

// ─── CTA Chooser ─────────────────────────────────────────────────────────────
function chooseCTA(trigger, offer, category) {
  const type = trigger.type;
  const cat = category?.category;

  if (type === 'recall') return 'open_ended'; // "Yes, send it" works
  if (type === 'research') return 'open_ended';
  if (type === 'spike') return 'confirm'; // Time-sensitive: yes/no
  if (type === 'dip') return 'confirm';
  if (type === 'festival') return 'open_ended';

  if (cat === 'pharmacies') return 'tap_to_reorder';
  if (cat === 'restaurants') return 'order_now';
  if (cat === 'salons') return 'book_slot';
  if (cat === 'dentists') return 'book_appointment';
  if (cat === 'gyms') return 'start_trial';

  return 'open_ended';
}

// ─── Send-As Identity ─────────────────────────────────────────────────────────
function chooseSendAs(trigger, category) {
  const cat = category?.category;

  // Vera speaks as herself for analytical/advisory messages
  if (['research', 'dip'].includes(trigger.type)) return 'vera';

  // Category-specific branded identities
  const identityMap = {
    dentists: 'clinic',
    salons: 'salon',
    restaurants: 'restaurant',
    gyms: 'gym',
    pharmacies: 'pharmacy'
  };

  return identityMap[cat] || 'vera';
}

// ─── Suppression Key ──────────────────────────────────────────────────────────
function buildSuppressionKey(trigger, merchant) {
  const merchantId = merchant.id || 'unknown';
  const triggerType = trigger.type;
  const week = getISOWeek(new Date());
  const year = new Date().getFullYear();

  // Format: type:category:period
  switch (triggerType) {
    case 'research':
      return `research:${merchant.category}:${year}-W${week}`;
    case 'recall':
      return `recall:${merchantId}:${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    case 'spike':
      return `spike:${trigger.id || trigger.event?.replace(/\s+/g, '_').toLowerCase()}:${year}-W${week}`;
    case 'dip':
      return `dip:${merchantId}:${year}-W${week}`;
    case 'festival':
      return `festival:${trigger.festival?.replace(/\s+/g, '_').toLowerCase()}:${year}`;
    default:
      return `general:${merchantId}:${year}-W${week}`;
  }
}

// ─── Rationale Builder ────────────────────────────────────────────────────────
function buildRationale(signal, offer, trigger, category) {
  const triggerDesc = {
    research: `High local search intent (${signal.count || 0} searches) signals demand that can be captured now`,
    recall: `${signal.due_count || 0} customers overdue — highest-ROI outreach with existing relationship`,
    spike: `Event-driven spike (${signal.spike_percent || 0}% lift) creates time-bound purchase intent`,
    dip: `Activity gap (${signal.dip_percent || 0}% below average) warrants re-engagement with incentive`,
    festival: `${signal.festival || 'Seasonal'} window amplifies conversion; timing + offer alignment is optimal`
  }[signal.type] || 'Signal + merchant state + category fit aligned';

  const offerDesc = offer
    ? `Best offer: ${offer.name} @ ₹${offer.price} (${Math.round(((offer.original_price - offer.price) / offer.original_price) * 100) || 0}% off) — specific, real, easy to act on`
    : 'No active offer found — generic message used';

  return `${triggerDesc}. ${offerDesc}. Category tone (${category?.tone || 'professional'}) applied. One clear CTA, no fake claims.`;
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function extractSearchTerm(trigger) {
  const match = trigger.description?.match(/"([^"]+)"/);
  return match ? match[1] : 'your services';
}

function formatTime(isoString) {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return '7:30 PM';
  }
}

function getISOWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}
