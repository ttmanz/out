import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { COLORS } from '../../constants/colors';

const TERMS_URL = 'https://find-mee.com/terms-of-service.html';
const PRIVACY_URL = 'https://find-mee.com/privacy-policy.html';

// Terms of Service + Privacy Policy agreement shown before an account is created or used.
// With `onToggle` it is a required checkbox (sign-up); without, a plain notice (login).
const TermsAgreement = ({ checked = false, onToggle }) => {
  const { t } = useTranslation();
  const isCheckbox = typeof onToggle === 'function';

  const links = (
    <Text style={styles.text}>
      {t(isCheckbox ? 'auth.terms.agreeLead' : 'auth.terms.noticeLead')}
      <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL)}>{t('auth.terms.tos')}</Text>
      {t('auth.terms.and')}
      <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL)}>{t('auth.terms.privacy')}</Text>
      {'.'}
    </Text>
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {isCheckbox && (
          <TouchableOpacity
            onPress={onToggle}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name={checked ? 'checkbox' : 'square-outline'}
              size={24}
              color={checked ? COLORS.primary : COLORS.textMuted}
            />
          </TouchableOpacity>
        )}
        <View style={styles.textWrap}>{links}</View>
      </View>
      <Text style={styles.rules}>{t('auth.terms.rules')}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  textWrap: { flex: 1 },
  text: { color: COLORS.textMuted, fontSize: 13, lineHeight: 19 },
  link: { color: COLORS.primary, fontWeight: '600', textDecorationLine: 'underline' },
  rules: { color: COLORS.textMuted, fontSize: 12, lineHeight: 17, marginTop: 6 },
});

export default TermsAgreement;
