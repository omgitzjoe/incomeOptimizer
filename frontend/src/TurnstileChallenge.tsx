import { Text } from 'react-native';

// Native challenge integration is not enabled. Existing native builds do not
// include the key while the provider's optional protection is disabled.
// If a native target sets the key prematurely it cannot submit auth actions.
export function Challenge(_props: {siteKey: string; onToken: (token: string) => void}) {
  return <Text>Open the Income Optimizer website to complete the security check.</Text>;
}
