import { supabase } from './supabase';

export const getSubscriptionPlans = () =>
  supabase
    .from('subscription_plans')
    .select('id, tier_key, label, price_display, venue_price_display, duration_months, badge, description, sort_order, revenuecat_product_id, venue_revenuecat_product_id, audience, venue_available')
    .eq('is_active', true)
    .order('sort_order');

// Admin-only: includes the RevenueCat product ids, not needed on the public-facing screen
export const getAllSubscriptionPlans = () =>
  supabase
    .from('subscription_plans')
    .select('id, tier_key, label, price_display, venue_price_display, duration_months, badge, description, sort_order, revenuecat_product_id, venue_revenuecat_product_id, audience, venue_available')
    .order('sort_order');

// Membership levels (Free/Silver/Gold/Platinum). Under the 'levels' mode each feature has a
// minimum level; see canAccessFeature() and feature_allowed() in the database.
export const getMembershipTiers = () =>
  supabase.from('membership_tiers').select('*').order('sort_order');

// Admin-only: RLS restricts this to profiles.is_admin = true
export const updateMembershipTier = (tierKey, fields) =>
  supabase.from('membership_tiers').update(fields).eq('tier_key', tierKey);

// A venue owner sees their own price where the admin has set one;
// otherwise everyone sees the regular member price.
export const planPriceFor = (plan, profile) =>
  (profile?.account_type === 'venue_owner' && plan.venue_price_display)
    ? plan.venue_price_display
    : plan.price_display;

export const updateSubscriptionPlan = (id, fields) =>
  supabase.from('subscription_plans').update(fields).eq('id', id);

// Subscription state is no longer client-writable — a DB trigger rejects
// any client update to profiles.subscription_plan/subscription_expires_at.
// It's set exclusively by the revenuecat-webhook Edge Function once
// RevenueCat confirms a real purchase.

export const getMyFeatureUnlocks = (userId) =>
  supabase.from('user_feature_unlocks').select('feature_key').eq('user_id', userId);

export const getSubscriptionSettings = () =>
  supabase.from('subscription_settings').select('*').eq('id', 'global').single();

// Admin-only: RLS restricts this to profiles.is_admin = true
export const updateSubscriptionSettings = (fields) =>
  supabase.from('subscription_settings').update(fields).eq('id', 'global');

export const getFeatureAccess = () =>
  supabase.from('feature_access').select('*').order('label');

// Progressive rollout: a feature row with enabled = false is hidden app-wide.
// Missing row / missing flag ⇒ treated as enabled.
export const isFeatureEnabled = (featureKey, featureMap) =>
  featureMap?.[featureKey]?.enabled !== false;

// Admin-only: RLS restricts this to profiles.is_admin = true
export const updateFeatureAccess = (featureKey, fields) =>
  supabase.from('feature_access').update(fields).eq('feature_key', featureKey);

const hasActivePlan = (profile) => {
  if (!profile?.subscription_plan || !profile?.subscription_expires_at) return false;
  return new Date(profile.subscription_expires_at) > new Date();
};

// Under 'free_except_venue' mode only: venue accounts get a trial window
// from signup (timed off profiles.created_at, since there's no separate
// trial-start column), then need an active subscription for the whole app.
const VENUE_TRIAL_DAYS = 30;
// Order of the membership levels, lowest first.
export const TIER_ORDER = ['free', 'silver', 'gold', 'platinum'];
export const tierRank = (tier) => Math.max(0, TIER_ORDER.indexOf(tier ?? 'free'));
export const tierLabel = (tier) => (tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : '');

const isBypassRole = (profile) => profile?.is_staff || profile?.is_admin;

const venueDaysLeftInTrial = (profile) => {
  if (!profile?.created_at) return 0;
  const trialEnd = new Date(profile.created_at).getTime() + VENUE_TRIAL_DAYS * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((trialEnd - Date.now()) / (1000 * 60 * 60 * 24)));
};

const isVenueLocked = (profile) =>
  profile?.account_type === 'venue_owner'
  && !hasActivePlan(profile)
  && venueDaysLeftInTrial(profile) <= 0;

// Resolves whether a member can currently post/write to a given feature,
// given the global subscription mode + that feature's paid flag.
//
// - 'free': everyone has full access everywhere.
// - 'free_except': everyone has full access, except the features on the
//   paid list, which cost their one-off price unless subscribed. Any
//   active subscription (any account type) fully bypasses this.
// - 'free_until': full access for everyone until the date. Once it passes,
//   any active subscription (any plan, any tier) is the sole requirement
//   for everything — no subscription, no posting anywhere, full stop.
//   The per-feature paid list does not apply in this mode.
// - 'feature_venue_plan': members are free except the paid list (same rule as
//   'free_except': any active subscription or a one-off unlock opens a paid feature).
//   Venue accounts get a free trial then a paid venue plan for the venue tools
//   (venueAccessStatus); an unpaid venue still works like a member otherwise.
// - 'free_except_venue': members have full free access, same as 'free'.
//   Venue accounts (account_type = 'venue_owner') get a 30-day trial from
//   signup, then need an active subscription for the whole app.
export const canAccessFeature = (featureKey, { profile, settings, featureMap, unlockedFeatureKeys, myTier }) => {
  // Admin-disabled feature: hidden for everyone, staff/admin included.
  if (featureMap?.[featureKey]?.enabled === false) return { allowed: false, disabled: true };

  if (isBypassRole(profile)) return { allowed: true };

  const mode = settings?.mode ?? 'free';

  if (mode === 'free_except_venue') {
    if (profile?.account_type !== 'venue_owner') return { allowed: true };
    return isVenueLocked(profile) ? { allowed: false, venueLocked: true } : { allowed: true };
  }

  // Levels: each feature has a minimum level (feature_access.min_tier). A member below it
  // is locked out (the database refuses the action too, see feature_allowed()).
  if (mode === 'levels') {
    const min = featureMap?.[featureKey]?.min_tier ?? 'free';
    if (tierRank(myTier) >= tierRank(min)) return { allowed: true };
    return { allowed: false, locked: true, requiredTier: min, featureKey };
  }

  // 'venue_plan' never blocks a feature (it locks venue tools separately).
  if (mode === 'free' || mode === 'venue_plan') return { allowed: true };

  if (mode === 'free_until') {
    const stillFree = settings?.free_until && new Date(settings.free_until) > new Date();
    if (stillFree) return { allowed: true };
    return hasActivePlan(profile) ? { allowed: true } : { allowed: false };
  }

  // 'feature_venue_plan': a Paid feature needs a subscription (no one-off unlock). The feature is
  // still shown; the app explains it and shows the prices when it is tapped.
  if (mode === 'feature_venue_plan') {
    if (hasActivePlan(profile) || !featureMap?.[featureKey]?.is_paid) return { allowed: true };
    return { allowed: false, locked: true, paidFeature: true, featureKey };
  }

  // mode === 'free_except' — any active subscription bypasses the paid list entirely
  if (hasActivePlan(profile)) return { allowed: true };
  const feature = featureMap?.[featureKey];
  if (!feature?.is_paid) return { allowed: true };
  if (unlockedFeatureKeys?.has(featureKey)) return { allowed: true };
  return { allowed: false, featureKey, price: feature.one_off_price };
};

export const subscriptionStatus = (profile, settings) => {
  if (isBypassRole(profile)) return { hasAccess: true, isOnTrial: false, isActive: true, daysLeft: 0, planId: 'staff' };

  const plan = profile?.subscription_plan;
  const expires = profile?.subscription_expires_at;
  const activePlan = hasActivePlan(profile);
  const activeDaysLeft = activePlan
    ? Math.max(0, Math.ceil((new Date(expires) - new Date()) / (1000 * 60 * 60 * 24)))
    : 0;

  const mode = settings?.mode ?? 'free';
  if (mode === 'free_except_venue' && profile?.account_type === 'venue_owner') {
    if (activePlan) return { hasAccess: true, isOnTrial: false, isActive: true, daysLeft: activeDaysLeft, planId: plan };
    const trialDaysLeft = venueDaysLeftInTrial(profile);
    if (trialDaysLeft > 0) return { hasAccess: true, isOnTrial: true, isActive: false, daysLeft: trialDaysLeft, planId: null };
    return { hasAccess: false, isOnTrial: false, isActive: false, daysLeft: 0, planId: null };
  }

  // Everyone else: v1 free rollout — full access either way, this just
  // reports plan status for display (e.g. "Current Plan" badge if they
  // happen to have one).
  if (activePlan) return { hasAccess: true, isOnTrial: false, isActive: true, daysLeft: activeDaysLeft, planId: plan };
  return { hasAccess: true, isOnTrial: false, isActive: false, daysLeft: 0, planId: null };
};

// Mirrors the tier resolution the enforce_daily_post_limit() DB trigger does:
// the active plan's tier if one exists and hasn't expired, otherwise 'free'.
export const resolveTierKey = (profile, plans) => {
  if (!hasActivePlan(profile)) return 'free';
  const plan = plans?.find((p) => p.id === profile.subscription_plan);
  return plan?.tier_key ?? 'free';
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Venue Plan mode: members are free, with no levels. A venue account has a free
// trial (settings.venue_trial_days from signup, editable by an admin) and then
// needs a paid venue plan to use the venue tools. This mirrors venue_has_access()
// in the database, which is what actually enforces it — this is for the screens.
export const venueAccessStatus = (profile, settings) => {
  const none = { applies: false, locked: false, inTrial: false, subscribed: false, trialDaysLeft: 0 };
  if (!['venue_plan', 'feature_venue_plan'].includes(settings?.mode) || profile?.account_type !== 'venue_owner' || isBypassRole(profile)) return none;
  if (hasActivePlan(profile)) return { applies: true, locked: false, inTrial: false, subscribed: true, trialDaysLeft: 0 };
  const trialDays = settings?.venue_trial_days ?? 30;
  const trialEnd = new Date(profile.created_at).getTime() + trialDays * DAY_MS;
  const trialDaysLeft = Math.max(0, Math.ceil((trialEnd - Date.now()) / DAY_MS));
  return { applies: true, locked: trialDaysLeft <= 0, inTrial: trialDaysLeft > 0, subscribed: false, trialDaysLeft };
};
