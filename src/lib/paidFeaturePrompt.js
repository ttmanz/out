import { Alert } from 'react-native';
import { ROUTES } from '../constants/routes';

// Feature + Venue Plan mode: a feature marked Paid is shown to everyone, but a member without a
// subscription gets this popup instead of the feature — what it is, and the price of each plan.

// The plans worth showing this account: venue accounts see the venue plans, everyone else the
// original member plans (never the tiered level plans).
export const plansForPrompt = (plans, profile) =>
  (plans ?? [])
    .filter((p) => (profile?.account_type === 'venue_owner'
      ? p.audience === 'venue'
      : p.audience !== 'venue' && !p.tier_key))
    .filter((p) => !!p.price_display)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

export const showPaidFeaturePrompt = ({ t, navigation, featureLabel, plans, profile }) => {
  const prices = plansForPrompt(plans, profile)
    .map((p) => `• ${p.label}: ${p.price_display}${p.badge ? ` (${p.badge})` : ''}`)
    .join('\n');
  const body = t('subscription.paidFeatureBody') + (prices ? `\n\n${prices}` : '');
  Alert.alert(
    t('subscription.paidFeatureTitle', { feature: featureLabel }),
    body,
    [
      { text: t('subscription.paidFeatureNotNow'), style: 'cancel' },
      { text: t('subscription.paidFeatureSubscribe'), onPress: () => navigation.navigate(ROUTES.SUBSCRIPTION) },
    ],
  );
};
