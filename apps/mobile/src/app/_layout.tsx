import { Caveat_700Bold } from '@expo-google-fonts/caveat';
import { Fredoka_400Regular, Fredoka_500Medium, Fredoka_600SemiBold, Fredoka_700Bold, useFonts } from '@expo-google-fonts/fredoka';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { ParentGate } from '@/components/parent-gate';
import { Button } from '@/components/ui';
import { openStore, useOtaUpdates, useUpdateRequired } from '@/lib/app-updates';
import { t } from '@/lib/i18n';
import { useAppStore } from '@/lib/store';
import { colors } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const hydrated = useAppStore((s) => s.hydrated);
  // Notebook look of the phone screens: Fredoka (rounded, easy to read) and Caveat (notes written by hand).
  const [fontsLoaded, fontError] = useFonts({ Fredoka_400Regular, Fredoka_500Medium, Fredoka_600SemiBold, Fredoka_700Bold, Caveat_700Bold });
  const ready = hydrated && (fontsLoaded || !!fontError);
  const reloadKey = useAppStore((s) => s.reloadKey);
  // A new app language remounts every screen (texts are translated while rendering).
  const appLang = useAppStore((s) => s.appLang);
  // New screens arrive over the air; a build too old for the server asks for the store update.
  useOtaUpdates();
  const updateRequired = useUpdateRequired();
  /** The store link leaves the app: parents only (Google Play Families). */
  const [storeGate, setStoreGate] = useState(false);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  if (updateRequired) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 }}>
        <StatusBar style="light" />
        <Text style={{ fontFamily: 'Fredoka_700Bold', fontSize: 26, color: colors.text, textAlign: 'center' }}>{t('Mise à jour nécessaire')}</Text>
        <Text style={{ fontFamily: 'Fredoka_400Regular', fontSize: 17, color: colors.text, textAlign: 'center', maxWidth: 420 }}>
          {t('Une nouvelle version de Cahio est disponible. Mets l’application à jour pour continuer.')}
        </Text>
        <Button label={t('Mettre à jour')} onPress={() => setStoreGate(true)} />
        <ParentGate
          visible={storeGate}
          onCancel={() => setStoreGate(false)}
          onPass={() => {
            setStoreGate(false);
            void openStore();
          }}
        />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Stack key={`${reloadKey}-${appLang}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
    </>
  );
}
