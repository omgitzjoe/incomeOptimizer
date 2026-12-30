import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { challengeMessage, challengeNavigation, challengeUrl } from './nativeChallengeProtocol';
import { useTheme } from './ui';

const page = challengeUrl(process.env.EXPO_PUBLIC_API_URL);

export function Challenge({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const { styles } = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [complete, setComplete] = useState(false);
  const active = useRef(true);
  const failedRef = useRef(false);
  const currentPage = useRef('');
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeAttempt = attempt;
  const clearTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = undefined; } };
  const fail = () => {
    if (!active.current || generation.current !== activeAttempt) return;
    failedRef.current = true; clearTimer(); onToken(''); setComplete(false); setFailed(true);
  };
  useEffect(() => {
    active.current = true;
    timer.current = setTimeout(fail, 60_000);
    return () => { active.current = false; clearTimer(); };
  }, [attempt]);
  if (!page || !siteKey) return <Text accessibilityRole="alert" style={styles.text}>The security check is not configured for this build.</Text>;
  const target = page;
  return <View>
    {!failed && <WebView
      key={attempt}
      source={{ uri: target }}
      // The exact HTTPS page is trusted; Cloudflare's frame is necessary for
      // the challenge. Nothing else can navigate or open a new window.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={({ url }) => challengeNavigation(url, target)}
      onLoadStart={({ nativeEvent }) => { currentPage.current = nativeEvent.url; }}
      onNavigationStateChange={({ url, loading }) => {
        currentPage.current = url;
        if (!loading && url !== target) fail();
      }}
      onOpenWindow={() => {}}
      setSupportMultipleWindows={true}
      javaScriptEnabled
      domStorageEnabled
      thirdPartyCookiesEnabled
      sharedCookiesEnabled={false}
      cacheEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      onError={fail}
      onHttpError={({ nativeEvent }) => { if (nativeEvent.url === target) fail(); }}
      onRenderProcessGone={fail}
      onMessage={({ nativeEvent }) => {
        if (!active.current || failedRef.current || generation.current !== activeAttempt) return;
        const message = challengeMessage(nativeEvent.url, target, nativeEvent.data, currentPage.current);
        if (!message) return;
        if (message.kind === 'token') {
          clearTimer(); onToken(message.token); setComplete(true);
          // Refresh before the provider's five-minute expiry; do not retain
          // or reuse tokens across authentication operations.
          timer.current = setTimeout(fail, 240_000);
        } else fail();
      }}
      containerStyle={{ flex: 0, height: 112 }}
      style={{ backgroundColor: 'white' }}
      scrollEnabled={false}
      accessibilityLabel="Security check"
    />}
    {complete && !failed && <Text style={styles.mute}>Security check complete.</Text>}
    {failed && <>
      <Text accessibilityRole="alert" style={styles.text}>Security check failed or expired.</Text>
      <Pressable accessibilityRole="button" onPress={() => {
        clearTimer(); onToken(''); failedRef.current = false; setFailed(false); setComplete(false);
        currentPage.current = ''; generation.current += 1; setAttempt(generation.current);
      }}><Text style={styles.label}>Retry security check</Text></Pressable>
    </>}
  </View>;
}
